#![cfg_attr(windows, windows_subsystem = "windows")]
#[path = "../service/mod.rs"]
mod service;
#[cfg(windows)]
#[path = "../win/mod.rs"]
mod win;
fn main() {
    let args: Vec<_> = std::env::args().collect();
    if args.get(1).is_some_and(|x| x == "--server") {
        if let Err(e) = tokio::runtime::Builder::new_multi_thread()
            .worker_threads(3)
            .enable_all()
            .build()
            .unwrap()
            .block_on(service::run(&args))
        {
            eprintln!("{e}");
            std::process::exit(1)
        }
        return;
    }
    #[cfg(windows)]
    win::main(&args)
}
