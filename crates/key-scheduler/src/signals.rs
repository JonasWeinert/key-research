//! What the Mac says about spare capacity: how long the user has been away from the keyboard
//! and mouse (HID idle time), whether it runs on power, its thermal state and memory pressure.
//! Background work borrows idle capacity only while all four allow it, and gives it back the
//! moment one of them changes.
use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Thermal {
    #[default]
    Nominal,
    Fair,
    Serious,
    Critical,
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Memory {
    #[default]
    Normal,
    Warning,
    Critical,
}

/// How hard the Mac asks for work to be shed.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Pressure {
    #[default]
    None,
    /// Thermal serious or memory warning: background work narrows to one slot, idle work stops.
    Shed,
    /// Thermal critical or memory critical: background and idle work pause, resident slots too.
    Critical,
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Signals {
    /// Seconds since the last keyboard, mouse or trackpad event.
    pub user_idle_secs: f64,
    pub on_power: bool,
    pub low_power_mode: bool,
    pub thermal: Thermal,
    pub memory: Memory,
}

impl Default for Signals {
    /// A user at the keyboard on power: no borrowing, no pressure.
    fn default() -> Self {
        Self { user_idle_secs: 0.0, on_power: true, low_power_mode: false, thermal: Thermal::Nominal, memory: Memory::Normal }
    }
}

/// The user counts as idle after this long without input.
pub const IDLE_AFTER_SECS: f64 = 120.0;

impl Signals {
    /// Whether background work may expand into spare capacity now.
    pub fn borrowing(&self) -> bool {
        self.user_idle_secs >= IDLE_AFTER_SECS && self.on_power && !self.low_power_mode && self.thermal == Thermal::Nominal && self.memory == Memory::Normal
    }

    pub fn pressure(&self) -> Pressure {
        if self.thermal >= Thermal::Critical || self.memory >= Memory::Critical {
            Pressure::Critical
        } else if self.thermal >= Thermal::Serious || self.memory >= Memory::Warning {
            Pressure::Shed
        } else {
            Pressure::None
        }
    }

    /// One line for the monitor's header.
    pub fn summary(&self) -> String {
        if self.borrowing() {
            return "Idle Mac on power: background work uses spare capacity".into();
        }
        let mut why = Vec::new();
        if self.user_idle_secs < IDLE_AFTER_SECS {
            why.push("you are using the Mac");
        }
        if !self.on_power {
            why.push("on battery");
        }
        if self.low_power_mode {
            why.push("Low Power Mode");
        }
        match self.thermal {
            Thermal::Nominal => {}
            Thermal::Fair => why.push("the Mac is warm"),
            Thermal::Serious | Thermal::Critical => why.push("the Mac is hot"),
        }
        match self.memory {
            Memory::Normal => {}
            Memory::Warning => why.push("memory is tight"),
            Memory::Critical => why.push("memory is critically low"),
        }
        format!("Background work keeps to its share: {}", why.join(", "))
    }
}

/// Where signals come from: the Mac, or a test's fake.
pub trait SignalSource: Send + Sync {
    fn read(&self) -> Signals;
}

/// Signals a test sets by hand.
#[derive(Default)]
pub struct FakeSignals(pub std::sync::Mutex<Signals>);
impl FakeSignals {
    pub fn set(&self, signals: Signals) {
        *self.0.lock().unwrap_or_else(|e| e.into_inner()) = signals;
    }
}
impl SignalSource for FakeSignals {
    fn read(&self) -> Signals {
        *self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
}

/// The Mac's own signals (other systems: a user at the keyboard on power, never borrowing).
pub struct SystemSignals;
impl SignalSource for SystemSignals {
    fn read(&self) -> Signals {
        #[cfg(target_os = "macos")]
        {
            mac::read()
        }
        #[cfg(not(target_os = "macos"))]
        {
            Signals::default()
        }
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{Memory, Signals, Thermal};
    use std::ffi::{c_char, c_int, c_void};

    #[link(name = "CoreGraphics", kind = "framework")]
    unsafe extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state: i32, event_type: u32) -> f64;
    }
    #[link(name = "IOKit", kind = "framework")]
    unsafe extern "C" {
        fn IOPSGetTimeRemainingEstimate() -> f64;
    }
    #[link(name = "Foundation", kind = "framework")]
    unsafe extern "C" {}
    #[link(name = "objc")]
    unsafe extern "C" {
        fn objc_getClass(name: *const c_char) -> *mut c_void;
        fn sel_registerName(name: *const c_char) -> *mut c_void;
        fn objc_msgSend();
    }
    unsafe extern "C" {
        fn sysctlbyname(name: *const c_char, old: *mut c_void, oldlen: *mut usize, new: *mut c_void, newlen: usize) -> c_int;
    }

    /// kCGEventSourceStateHIDSystemState and kCGAnyInputEventType.
    const HID_SYSTEM_STATE: i32 = 1;
    const ANY_INPUT_EVENT: u32 = !0;
    /// kIOPSTimeRemainingUnlimited: drawing from AC power.
    const UNLIMITED: f64 = -2.0;

    fn send_isize(receiver: *mut c_void, selector: &'static [u8]) -> isize {
        // SAFETY: objc_msgSend called with the signature of a no-argument method that returns
        // NSInteger/BOOL, on a class object or instance the Objective-C runtime gave us.
        unsafe {
            let send: extern "C" fn(*mut c_void, *mut c_void) -> isize = std::mem::transmute(objc_msgSend as *const ());
            send(receiver, sel_registerName(selector.as_ptr().cast()))
        }
    }

    fn process_info() -> *mut c_void {
        // SAFETY: +[NSProcessInfo processInfo] returns the shared instance.
        unsafe {
            let class = objc_getClass(c"NSProcessInfo".as_ptr());
            let send: extern "C" fn(*mut c_void, *mut c_void) -> *mut c_void = std::mem::transmute(objc_msgSend as *const ());
            send(class, sel_registerName(c"processInfo".as_ptr()))
        }
    }

    fn memory_level() -> Memory {
        let mut level: c_int = 0;
        let mut len = std::mem::size_of::<c_int>();
        // SAFETY: reads one int into `level`.
        let ok = unsafe { sysctlbyname(c"kern.memorystatus_vm_pressure_level".as_ptr(), (&mut level as *mut c_int).cast(), &mut len, std::ptr::null_mut(), 0) } == 0;
        match (ok, level) {
            (true, 4) => Memory::Critical,
            (true, 2) => Memory::Warning,
            _ => Memory::Normal,
        }
    }

    pub fn read() -> Signals {
        // SAFETY: plain C calls without pointers.
        let idle = unsafe { CGEventSourceSecondsSinceLastEventType(HID_SYSTEM_STATE, ANY_INPUT_EVENT) };
        let remaining = unsafe { IOPSGetTimeRemainingEstimate() };
        let info = process_info();
        let (thermal, low_power) = if info.is_null() {
            (Thermal::Nominal, false)
        } else {
            let thermal = match send_isize(info, b"thermalState\0") {
                1 => Thermal::Fair,
                2 => Thermal::Serious,
                3 => Thermal::Critical,
                _ => Thermal::Nominal,
            };
            (thermal, send_isize(info, b"isLowPowerModeEnabled\0") & 0xff != 0)
        };
        Signals { user_idle_secs: if idle.is_finite() { idle.max(0.0) } else { 0.0 }, on_power: remaining == UNLIMITED, low_power_mode: low_power, thermal, memory: memory_level() }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn borrowing_needs_idle_power_cool_and_memory() {
        let idle = Signals { user_idle_secs: 600.0, ..Signals::default() };
        assert!(idle.borrowing());
        assert!(!Signals { user_idle_secs: 5.0, ..idle }.borrowing());
        assert!(!Signals { on_power: false, ..idle }.borrowing());
        assert!(!Signals { low_power_mode: true, ..idle }.borrowing());
        assert!(!Signals { thermal: Thermal::Fair, ..idle }.borrowing());
        assert!(!Signals { memory: Memory::Warning, ..idle }.borrowing());
        assert_eq!(Signals { thermal: Thermal::Serious, ..idle }.pressure(), Pressure::Shed);
        assert_eq!(Signals { memory: Memory::Critical, ..idle }.pressure(), Pressure::Critical);
        assert!(Signals { on_power: false, ..idle }.summary().contains("on battery"));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_the_macs_signals() {
        let signals = SystemSignals.read();
        assert!(signals.user_idle_secs >= 0.0);
    }
}
