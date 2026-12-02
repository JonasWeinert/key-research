// org.key.search over a workspace host's real store, seams and dispatch (docs/architecture/
// plugin-packages.md, "Tests"): the search everywhere answers every caller's shape as its host
// command does (moved from the host's inbox test), through the host's `library.search` seam; the
// library's status comes from the library with indexing merged in; turned off, its actions and
// commands are refused while the library, notes and the library's status keep working, its index
// stays, and turned on it answers as before. The host compiles this file under cfg(test) from
// its generated registration list (plugins.rs).
mod tests {
    use crate::actions::files_tests::ok;
    use crate::actions::tests::with_workspace_action_host;
    use serde_json::{Value, json};

    #[test]
    fn search_everywhere_answers_every_callers_shape_like_the_host_command() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            let both = |action: &str, command: &str, args: Value| {
                let answer = run(action, args.clone());
                assert_eq!(answer, legacy(command, args), "{action}");
                answer
            };
            run("note.save", json!({"title":"Sleep spindles","body":"Spindles and recall"}));
            run("library.source.create", json!({"source":{"kind":"reference","title":"Sleep and memory","indexStatus":"metadata"}}));
            for args in [
                json!({"text":"sleep","kinds":null,"titlesOnly":false,"limit":null,"filters":[],"phase":"titles"}),
                json!({"text":"sleep","kinds":["note"],"titlesOnly":true,"limit":4,"filters":[]}),
                json!({"text":"sleep","counted":true,"limit":30,"filters":[],"item":null,"show":[]}),
                json!({"text":"row","kinds":["record"],"phase":"titles","limit":60}),
                json!({}),
            ] {
                let found = both("library.find", "store_find", args.clone());
                assert!(found["titles"].is_array(), "{found}");
            }
            assert!(both("library.find", "store_find", json!({"text":"sleep","phase":"titles"}))["titles"].to_string().contains("Sleep spindles"));
        });
    }

    #[test]
    fn turned_off_search_is_refused_the_library_and_its_status_keep_working_and_on_again_it_answers() {
        with_workspace_action_host(false, |_, legacy, reply| {
            let run = |action: &str, params: Value| ok(reply, action, params);
            legacy("store_index_control", json!({"action":"pause"}));
            run("note.save", json!({"title":"Sleep spindles","body":"Spindles and recall"}));
            run("library.source.create", json!({"source":{"kind":"reference","title":"Sleep and memory","indexStatus":"metadata"}}));
            let titles = json!({"text":"sleep","phase":"titles"});
            assert!(run("library.find", titles.clone())["titles"].to_string().contains("Sleep spindles"));
            // The library's status, with indexing's part while Search is on.
            let status = run("library.status.get", json!({}));
            assert!(status["counts"].is_object() && status["activity"].is_object(), "{status}");
            assert_eq!(run("search.index.status", json!({}))["counts"], status["counts"]);

            let disable = |ids: Value| legacy("plugins_state", json!({"disabled": ids}));
            disable(json!(["org.key.search"]));
            // Off: its actions and commands are refused (with the reason)…
            let refused = |run: &dyn Fn()| std::panic::catch_unwind(std::panic::AssertUnwindSafe(run)).is_err();
            assert!(refused(&|| drop(run("library.find", titles.clone()))));
            assert!(refused(&|| drop(run("search.index.control", json!({"action":"resume"})))));
            assert!(refused(&|| drop(legacy("store_find", titles.clone()))));
            assert!(refused(&|| drop(legacy("store_search", json!({"text":"sleep"})))));
            assert!(refused(&|| drop(legacy("store_analysis_options", json!({})))));
            // …while the library, notes and the library's status keep working (indexing reads idle).
            let off = run("library.status.get", json!({}));
            assert_eq!((off["busy"].clone(), off["activity"].clone()), (json!(false), Value::Null), "{off}");
            assert_eq!(off["counts"], status["counts"]);
            assert_eq!(run("library.source.list", json!({}))["total"], 1);
            assert!(run("note.list", json!({})).to_string().contains("Sleep spindles"));

            disable(json!([]));
            assert!(run("library.find", titles)["titles"].to_string().contains("Sleep spindles"));
            assert!(run("library.status.get", json!({}))["activity"].is_object());
        });
    }
}
