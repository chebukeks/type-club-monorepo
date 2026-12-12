#![deny(unsafe_code)]
use napi::{Env, Task, bindgen_prelude::AsyncTask};
use napi_derive::napi;
use std::path::PathBuf;
use workspace_fs::port::visible;
mod tree;
use tree::scan;

// The I/O adapter is exercised against real temporary directories by ../workspace-fs/workspace.test.mjs.
// Parent 0 denotes the root. Other parents are one-based indexes in the flat result.
#[napi(object)]
pub struct Entry {
    pub parent: u32,
    pub name: String,
    pub directory: bool,
}

pub struct Scan {
    pub root: PathBuf,
}

impl Task for Scan {
    type Output = Vec<Entry>;
    type JsValue = Vec<Entry>;

    fn compute(&mut self) -> napi::Result<Self::Output> {
        scan(&self.root).map_err(|error| napi::Error::from_reason(error.to_string()))
    }

    fn resolve(&mut self, _: Env, entries: Self::Output) -> napi::Result<Self::JsValue> {
        Ok(entries)
    }
}

#[napi(js_name = "scanWorkspace")]
pub fn scan_workspace(root: String) -> AsyncTask<Scan> {
    AsyncTask::new(Scan { root: root.into() })
}
