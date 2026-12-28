fn main() -> std::process::ExitCode {
    crew_core::fault::abort_outside_calls();
    crew_cli::main()
}
