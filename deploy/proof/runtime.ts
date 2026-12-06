import perlModule from "./generated/perl.wasm";
import { MemoryFileSystem, ZeroPerl } from "./generated/zeroperl.js";
import { groups, readPack, type Assets } from "./packs.ts";
import {runCgi, type Page} from "../engine/cgi.ts";
export type {Page} from "../engine/cgi.ts";

export async function generate(page: Page, params: URLSearchParams, assets: Assets) {
  const vfs = new MemoryFileSystem({"/": "", "/zeroperl": ""});
  const languages = ["lang1", "lang2", "langfb"].map(k => params.get(k) || "English");
  const selected = new Set(["program", "tables", "Ordinarium", "Latin", "English", ...languages]);
  for (const language of languages) selected.add(language.split("-")[0]);
  if (params.get("interlinear") === "1") selected.add("lexicon");
  for (const group of selected) {
    for (const part of groups[group] ?? []) {
      for (const {name, view} of await readPack(assets, part)) vfs.addFile(name, view);
    }
  }
  return runCgi(ZeroPerl, perlModule, vfs, page, params.toString());
}
