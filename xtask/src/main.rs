//! `cargo run -p xtask -- web [FOLDER]` builds the web demo into a folder that can be served
//! as it is. The default is `~/share/web`.

use std::error::Error;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::{env, fs};

use pixelworld_core::bundle::{Bundle, FileResult, block_on};

const USAGE: &str = "usage: cargo run -p xtask -- web [FOLDER]";
const WASM: &str = "wasm32-unknown-unknown";

fn main() -> Result<(), Box<dyn Error>> {
    let args: Vec<String> = env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    match args[..] {
        ["web"] => build_web(&shared_folder()?),
        ["web", folder] => build_web(Path::new(folder)),
        _ => Err(USAGE.into()),
    }
}

// The shared folder has to be there already: a new one would be inside the container, where
// nobody would find it.
fn shared_folder() -> Result<PathBuf, Box<dyn Error>> {
    let share = env::home_dir().ok_or("there is no home folder")?.join("share");
    if !share.is_dir() {
        return Err(format!("{} doesn't exist. {USAGE}", share.display()).into());
    }
    Ok(share.join("web"))
}

fn build_web(out: &Path) -> Result<(), Box<dyn Error>> {
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("..").canonicalize()?;
    let target = root.join("target");
    let status = Command::new(env::var_os("CARGO").unwrap_or("cargo".into()))
        .current_dir(&root)
        .args(["build", "--release", "--package", "pixelworld-web", "--target", WASM])
        .arg("--target-dir")
        .arg(&target)
        .status()?;
    if !status.success() {
        return Err("the build failed".into());
    }

    fs::create_dir_all(out)?;
    wasm_bindgen_cli_support::Bindgen::new()
        .input_path(target.join(WASM).join("release/pixelworld_web.wasm"))
        .web(true)?
        .typescript(false)
        // The script finds the wasm file beside itself.
        .omit_default_module_path(false)
        .generate(out)?;

    let page = fs::read_to_string(root.join("www/index.html"))?;
    fs::write(out.join("index.html"), page_for_rust(&page)?)?;
    fs::copy(root.join("crates/web/main.js"), out.join("main.js"))?;
    fs::copy(root.join("references/references.json"), out.join("references.json"))?;
    copy_bundle(&root.join("www"), out)?;

    let size = fs::metadata(out.join("pixelworld_web_bg.wasm"))?.len();
    println!("wrote {}, with {size} bytes of wasm", out.display());
    Ok(())
}

// Copy the files that the demo asks for, by loading it.
fn copy_bundle(from: &Path, to: &Path) -> Result<Bundle, String> {
    let copy = |path: &String| -> FileResult {
        let describe = |error: std::io::Error| format!("{path}: {error}");
        let contents = fs::read(from.join(path)).map_err(describe)?;
        let copied = to.join(path);
        fs::create_dir_all(copied.parent().unwrap_or(to)).map_err(describe)?;
        fs::write(copied, &contents).map_err(describe)?;
        Ok(contents)
    };
    block_on(Bundle::load(async |paths: Vec<String>| paths.iter().map(copy).collect()))
}

// The same page as the JavaScript demo's, with another script.
fn page_for_rust(page: &str) -> Result<String, String> {
    let [start, end] = ["<!-- type=\"module\"", "</script>"]
        .map(|text| page.find(text).ok_or(format!("www/index.html has no {text}")));
    let (before, after) = (&page[..start?], &page[end? + "</script>".len()..]);
    let page = format!("{before}<script type=\"module\" src=\"main.js\"></script>{after}");
    Ok(page.replace("demo.js", "the demo"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_script_and_comments_of_the_page_change() {
        let page = include_str!("../../www/index.html");
        let ours = page_for_rust(page).unwrap();
        assert!(!ours.contains("demo.js"));
        assert_eq!(ours.matches("<script").count(), 1);
        assert!(ours.contains(r#"<script type="module" src="main.js"></script>"#));
        let kept = |text: &str| {
            let end = text.find("</main>").unwrap();
            text[..end].replace("demo.js", "the demo")
        };
        assert_eq!(kept(&ours), kept(page));
    }

    #[test]
    fn a_page_without_the_script_is_an_error() {
        assert!(page_for_rust("<html></html>").is_err());
    }
}
