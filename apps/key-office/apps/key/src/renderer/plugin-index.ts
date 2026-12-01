// The shell loads every plugin's renderer half from here, and nothing else imports one
// (docs/architecture/plugin-packages.md): the areas not yet moved (renderer/plugins/*.tsx) and
// the plugin packages' ui/index.tsx (plugins/org.key.<name>/ui). Each registers its
// contributions through the shell's points when it loads. The bundler's glob is the index: it
// lists exactly the packages in the repository, so adding a package needs no edit here.
const areas = import.meta.glob("./plugins/*.tsx", { eager: true });
const packages = import.meta.glob("../../../../../../plugins/org.key.*/ui/index.tsx", { eager: true });
// A package's explanations (its ui/help.ts, the help point): loaded with it, before its views.
const help = import.meta.glob("../../../../../../plugins/org.key.*/ui/help.ts", { eager: true });

/** The loaded modules, by file (tests and Settings › Plugins read which ran). */
export const pluginModules = { ...areas, ...packages };
/** The packages' explanations, by file. */
export const helpModules = help;
