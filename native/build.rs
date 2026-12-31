use std::{env, path::PathBuf, process::Command};
fn main() {
    println!("cargo:rerun-if-changed=../.cache/windows/Studio.ico");
    if env::var("TARGET").unwrap() != "x86_64-pc-windows-gnullvm" {
        return;
    }
    let icon = PathBuf::from("../.cache/windows/Studio.ico")
        .canonicalize()
        .expect("Generate Studio.ico with build-windows.sh");
    let dir = PathBuf::from(env::var_os("OUT_DIR").unwrap());
    let rc = dir.join("icon.rc");
    let obj = dir.join("icon.o");
    std::fs::write(&rc, format!("1 ICON \"{}\"\n", icon.display())).unwrap();
    assert!(Command::new("x86_64-w64-mingw32-windres")
        .arg(&rc)
        .arg(&obj)
        .status()
        .unwrap()
        .success());
    println!("cargo:rustc-link-arg-bin=studio-host={}", obj.display());
}
