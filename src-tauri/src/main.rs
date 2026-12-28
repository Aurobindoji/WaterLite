#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    waterlite_lib::run(waterlite_lib::App::Water)
}
