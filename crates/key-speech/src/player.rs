//! The player: a queue of sentences, the one being read, and the worker thread that speaks it.

use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};

#[cfg(not(target_arch = "wasm32"))]
use crate::system::{Choice, Spoken, speak};
use crate::{MAX_RATE, MIN_RATE};

/// What the player reads: a sentence's text and the language to speak it in (a BCP 47 tag, or
/// `None` for the system's default voice). Where the sentence is stays the owner's business.
pub trait Speakable: Clone + Send + 'static {
    fn text(&self) -> &str;
    fn lang(&self) -> Option<&str>;
}

/// Reading state.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum State {
    Stopped,
    Playing,
    Paused,
}

impl State {
    pub fn name(self) -> &'static str {
        match self {
            State::Stopped => "stopped",
            State::Playing => "playing",
            State::Paused => "paused",
        }
    }
}

/// How sentences are spoken.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Backend {
    /// The system's speech program (or the user's own speech command).
    System,
    /// Silent; a sentence lasts until something interrupts it (tests, speech turned off).
    Hold,
    /// Silent; every sentence finishes at once (tests).
    Instant,
}

/// The player's state at one moment, read under one lock.
#[derive(Clone, Debug, PartialEq)]
pub struct Snapshot<T> {
    pub state: State,
    pub index: usize,
    pub count: usize,
    pub rate: f32,
    /// The sentence being read (or paused on); `None` while stopped.
    pub current: Option<T>,
    pub error: Option<String>,
}

pub(crate) struct Shared<T> {
    pub(crate) queue: Vec<T>,
    pub(crate) index: usize,
    pub(crate) state: State,
    rate: f32,
    /// Bumped on every change that should stop the sentence being spoken.
    generation: u64,
    pub(crate) error: Option<String>,
    /// A worker thread is running (cleared under the lock as it exits).
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    running: bool,
    /// Bumped when a reading starts: a worker thread can outlive a reading (a pause, then a new
    /// Read Aloud), and what it learnt about the system's speech programs is per reading.
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    pub(crate) readings: u64,
    /// The voice the user chose (a name from [`crate::voices`]), instead of the voice of each
    /// sentence's language.
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    voice: Option<String>,
    /// The user's own speech command (a local or self-hosted text-to-speech program), instead of
    /// the system's speech program.
    #[cfg_attr(target_arch = "wasm32", allow(dead_code))]
    command: Option<String>,
}

/// The Read Aloud player.
pub struct Player<T: Speakable> {
    pub(crate) shared: Arc<(Mutex<Shared<T>>, Condvar)>,
    pub backend: Backend,
}

impl<T: Speakable> Default for Player<T> {
    fn default() -> Self {
        Player {
            shared: Arc::new((
                Mutex::new(Shared {
                    queue: Vec::new(),
                    index: 0,
                    state: State::Stopped,
                    rate: 1.0,
                    generation: 0,
                    error: None,
                    running: false,
                    readings: 0,
                    voice: None,
                    command: None,
                }),
                Condvar::new(),
            )),
            backend: if cfg!(test) { Backend::Hold } else { Backend::System },
        }
    }
}

pub(crate) fn lock<T>(m: &Mutex<Shared<T>>) -> MutexGuard<'_, Shared<T>> {
    m.lock().unwrap_or_else(PoisonError::into_inner)
}

/// A voice name or speech command as the user typed it: `None` when blank.
fn chosen(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

impl<T: Speakable> Player<T> {
    /// Change the shared state, stop the current sentence and wake the worker.
    fn change(&mut self, f: impl FnOnce(&mut Shared<T>)) {
        {
            let (m, cv) = &*self.shared;
            let mut s = lock(m);
            f(&mut s);
            s.generation = s.generation.wrapping_add(1);
            cv.notify_all();
        }
        self.ensure_worker();
    }

    /// Start reading `queue` from its first sentence.
    pub fn start(&mut self, queue: Vec<T>) {
        self.start_at(queue, 0);
    }

    /// Start reading `queue` from sentence `index`.
    pub fn start_at(&mut self, queue: Vec<T>, index: usize) {
        self.change(|s| {
            s.state = if queue.is_empty() { State::Stopped } else { State::Playing };
            s.index = index.min(queue.len().saturating_sub(1));
            s.queue = queue;
            s.error = None;
            s.readings = s.readings.wrapping_add(1);
        });
    }

    /// Pause, or carry on (a finished reading starts again from the top).
    pub fn play_pause(&mut self) {
        self.change(|s| {
            s.state = match s.state {
                State::Playing => State::Paused,
                _ if s.queue.is_empty() => State::Stopped,
                _ => {
                    if s.index >= s.queue.len() {
                        s.index = 0;
                    }
                    s.error = None;
                    State::Playing
                }
            };
        });
    }

    /// Move by `delta` sentences; a stopped player starts playing there.
    pub fn skip(&mut self, delta: i64) {
        self.change(|s| {
            let last = s.queue.len().saturating_sub(1) as i64;
            let at = (s.index.min(s.queue.len()) as i64).saturating_add(delta).clamp(0, last.max(0));
            s.index = at as usize;
            if s.state == State::Stopped && !s.queue.is_empty() {
                s.state = State::Playing;
            }
        });
    }

    /// Set the speed (1.0 = normal); the current sentence restarts at the new speed.
    pub fn set_rate(&mut self, rate: f32) {
        let r = if rate.is_finite() { rate.clamp(MIN_RATE, MAX_RATE) } else { 1.0 };
        self.restart_with(|s| s.rate = r);
    }

    /// Speak with this voice (a name from [`crate::voices`]) rather than the voice of each
    /// sentence's language; `None` goes back to choosing by language. The current sentence
    /// restarts in the new voice.
    pub fn set_voice(&mut self, voice: Option<String>) {
        let voice = chosen(voice);
        self.restart_with(|s| s.voice = voice);
    }

    /// Speak through this command instead of the system's speech program: it gets the sentence
    /// on stdin and `KEY_SPEECH_LANG`, `KEY_SPEECH_RATE`, `KEY_SPEECH_WPM` and `KEY_SPEECH_VOICE`
    /// in its environment, and runs in the shell (`sh -c`, Windows `cmd /C`). `None` goes back to
    /// the system's speech program.
    pub fn set_command(&mut self, command: Option<String>) {
        let command = chosen(command);
        self.restart_with(|s| s.command = command);
    }

    /// A setting that restarts the sentence being spoken, when one is.
    fn restart_with(&mut self, f: impl FnOnce(&mut Shared<T>)) {
        if self.state() == State::Playing {
            self.change(f);
        } else {
            f(&mut lock(&self.shared.0));
        }
    }

    /// Stop reading.
    pub fn stop(&mut self) {
        self.change(|s| s.state = State::Stopped);
    }

    pub fn state(&self) -> State {
        lock(&self.shared.0).state
    }
    pub fn rate(&self) -> f32 {
        lock(&self.shared.0).rate
    }
    pub fn voice(&self) -> Option<String> {
        lock(&self.shared.0).voice.clone()
    }
    pub fn command(&self) -> Option<String> {
        lock(&self.shared.0).command.clone()
    }
    /// The sentence being read (or paused on).
    pub fn current(&self) -> Option<T> {
        let s = lock(&self.shared.0);
        if s.state == State::Stopped { None } else { s.queue.get(s.index).cloned() }
    }
    /// (index, number of sentences).
    pub fn progress(&self) -> (usize, usize) {
        let s = lock(&self.shared.0);
        (s.index, s.queue.len())
    }
    /// The last speech error (no speech program…), if any.
    pub fn error(&self) -> Option<String> {
        lock(&self.shared.0).error.clone()
    }

    /// State, place, speed, sentence and error together.
    pub fn snapshot(&self) -> Snapshot<T> {
        let s = lock(&self.shared.0);
        Snapshot {
            state: s.state,
            index: s.index,
            count: s.queue.len(),
            rate: s.rate,
            current: if s.state == State::Stopped { None } else { s.queue.get(s.index).cloned() },
            error: s.error.clone(),
        }
    }

    #[cfg(target_arch = "wasm32")]
    fn ensure_worker(&mut self) {
        let (m, _) = &*self.shared;
        let mut s = lock(m);
        if s.state == State::Playing && self.backend == Backend::System {
            s.state = State::Stopped;
            s.error = Some("Read Aloud isn't available in the browser".into());
        }
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn ensure_worker(&mut self) {
        let mut s = lock(&self.shared.0);
        if s.state != State::Playing || s.running {
            return;
        }
        s.running = true;
        let shared = Arc::clone(&self.shared);
        let backend = self.backend;
        if let Err(e) = std::thread::Builder::new().name("read-aloud".into()).spawn(move || worker(&shared, backend)) {
            s.running = false;
            s.state = State::Stopped;
            s.error = Some(format!("couldn't start Read Aloud: {e}"));
        }
    }
}

impl<T: Speakable> Drop for Player<T> {
    fn drop(&mut self) {
        let (m, cv) = &*self.shared;
        let mut s = lock(m);
        s.state = State::Stopped;
        s.generation = s.generation.wrapping_add(1);
        cv.notify_all();
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn worker<T: Speakable>(shared: &(Mutex<Shared<T>>, Condvar), backend: Backend) {
    let (m, cv) = shared;
    let mut reading = None;
    loop {
        let (text, lang, generation, rate, readings, choice) = {
            let mut s = lock(m);
            while s.state == State::Paused {
                s = cv.wait(s).unwrap_or_else(PoisonError::into_inner);
            }
            if s.state == State::Stopped {
                s.running = false;
                return;
            }
            match s.queue.get(s.index) {
                Some(u) => (
                    u.text().to_string(),
                    u.lang().map(str::to_string),
                    s.generation,
                    s.rate,
                    s.readings,
                    Choice { voice: s.voice.clone(), command: s.command.clone() },
                ),
                None => {
                    s.state = State::Stopped;
                    s.running = false;
                    return;
                }
            }
        };
        // A new reading asks the system afresh which speech programs it has.
        if reading != Some(readings) {
            reading = Some(readings);
            crate::system::new_reading();
        }
        let changed = || lock(m).generation != generation;
        let outcome = match backend {
            Backend::System => speak(&text, lang.as_deref(), rate, &choice, &changed),
            Backend::Instant => Spoken::Done,
            Backend::Hold => {
                let mut s = lock(m);
                while s.generation == generation {
                    s = cv.wait(s).unwrap_or_else(PoisonError::into_inner);
                }
                Spoken::Interrupted
            }
        };
        let mut s = lock(m);
        if s.generation != generation {
            continue;
        }
        match outcome {
            Spoken::Done => {
                s.index += 1;
                if s.index >= s.queue.len() {
                    s.state = State::Stopped;
                    s.running = false;
                    return;
                }
            }
            Spoken::Interrupted => {}
            Spoken::Halted(why) => {
                s.state = State::Paused;
                s.error = Some(why);
            }
            Spoken::Failed(e) => {
                s.state = State::Stopped;
                s.error = Some(e);
                s.running = false;
                return;
            }
        }
    }
}
