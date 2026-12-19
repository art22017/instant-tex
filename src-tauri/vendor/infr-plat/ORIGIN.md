Source: https://github.com/kryptic-sh/infr/tree/0467360f11041579644908d95f4e4ad7ff7ef9b4/crates/infr-plat (MIT).
Local changes: materialized Cargo workspace dependency versions and narrowly enabled the existing UCRT implementation for x86_64-pc-windows-gnullvm. Use an LLVM-MinGW UCRT toolchain, not MSVCRT. Ordinary Windows MSVC and Unix behavior are unchanged.
