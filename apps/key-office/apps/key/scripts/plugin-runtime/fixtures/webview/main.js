"use strict";
const host = self.keyPluginHost;
host.listen((m) => { if (m.t === "activate") host.post({ t: "ready", protocol: 1, surfaces: [], actions: [] }); });
