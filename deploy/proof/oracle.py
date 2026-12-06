"""Run the unchanged CGI from a pinned Git archive on a case-sensitive filesystem."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
from urllib.parse import urlencode
from build import HERE, ROOT, UPSTREAM


def coverage(tree):
    cases = json.loads((HERE / "cases.json").read_text())
    hours = ["Matutinum", "Laudes", "Prima", "Tertia", "Sexta", "Nona", "Vespera", "Completorium"]
    for kind, script in [("horas", "officium.pl"), ("missa", "missa.pl")]:
        dialog = (tree / "web/www" / kind / (kind + ".dialog")).read_text(encoding="utf8")
        def choices(section):
            row = re.search(r"^\[" + section + r"\]\s*\n([^\n]+)", dialog, re.M)[1]
            return [pair.split("/")[-1].strip() for pair in row.split(",")]
        versions, languages = choices("versions"), choices("languages")
        for i in range(max(len(versions), len(languages))):
            params = {"date1": "02-25-2024", "version": versions[i % len(versions)],
                      "lang2": languages[i % len(languages)],
                      "command":"pray" + (hours[i % len(hours)] if kind == "horas" else "SanctaMissa")}
            cases.append({"id":f"{kind}-{i:02}", "page":kind + "/" + script, "params":params, "markers":[]})
    common = {"date1":"12-08-2024", "lang2":"English", "version":"Rubrics 1960 - 1960"}
    extra = [
        ("compare-hours","horas/Cofficium.pl",{"command":"prayLaudes","version2":"Divino Afflatu - 1954"}),
        ("mobile","horas/Pofficium.pl",{"command":"prayPrima"}),
        ("compare-mass","missa/Cmissa.pl",{"command":"praySanctaMissa","version2":"Tridentine - 1570"}),
        ("reading","horas/officium.pl",{"command":"prayLaudes","interlinear":"1","nonumbers":"1","nofancychars":"1","priest":"1"}),
        ("votive","missa/missa.pl",{"command":"praySanctaMissa","votive":"C9","rubrics":"1","solemn":"1","Propers":"1"}),
        ("chant","horas/officium.pl",{"command":"prayVespera","lang1":"Latin-gabc","lang2":"English"}),
        ("fragment","horas/officium.pl",{"command":"prayLaudes","content":"1"}),
        ("settings","horas/officium.pl",{"command":"setupparameters"}),
        ("diocese","horas/kalendar.pl",{"kmonth":"3","kyear":"2024","dioecesis":"Urbis"}),
        ("whole-year","horas/kalendar.pl",{"kmonth":"14","kyear":"2024"}),
        ("office-popup","horas/popup.pl",{"command":"Laudes","popup":"$Pater noster"}),
        ("mass-popup","missa/mpopup.pl",{"popup":"Ante"}),
        ("epub-mass","missa/Emissa.pl",{"command":"praySanctaMissa"}),
        ("ical","horas/kalendar.pl",{"kyear":"2024","format":"ical"}),
        ("ical-comm","horas/kalendar.pl",{"kyear":"2024","format":"ical_comm"}),
    ]
    for name, page, options in extra:
        cases.append({"id":name, "page":page, "params":{**common, **options}, "markers":[]})
    return cases

out = HERE / "reference"
out.mkdir(parents=True, exist_ok=True)
with tempfile.TemporaryDirectory() as tmp:
    tree = Path(tmp)
    with subprocess.Popen(["git", "-c", "core.autocrlf=false", "-c", "core.eol=lf", "archive", UPSTREAM, "web", "lexicon-tools", "t", "standalone/tools/epubgen2"],
                          cwd=ROOT, stdout=subprocess.PIPE) as git:
        subprocess.run(["tar", "-xf", "-", "-C", tmp], stdin=git.stdout, check=True)
        if git.wait():
            raise RuntimeError("git archive failed")
    subprocess.run(["prove", "-r", "-I", "web/cgi-bin", "t"], cwd=tree, check=True)
    with (out / "calendar.tsv").open("wb") as rows:
        subprocess.run(["perl", "-Iweb/cgi-bin", HERE / "calendar-reference.pl"], cwd=tree, stdout=rows, check=True)
    cases = coverage(tree)
    for case in cases:
        page = case["page"]
        script = tree / "web/cgi-bin" / page
        env = dict(os.environ, REQUEST_METHOD="GET", SCRIPT_NAME="/cgi-bin/" + page,
                   QUERY_STRING=urlencode(case["params"]), TZ="UTC", HTTP_COOKIE="")
        raw = subprocess.check_output(["perl", script.name], cwd=script.parent, env=env)
        # CGI transport headers contain expiring cookies. Preserve the entire HTML entity.
        html = raw if raw.startswith(b"<?xml ") else re.split(rb"\r?\n\r?\n", raw, maxsplit=1)[1]
        for marker in case["markers"]:
            if marker.encode() not in html:
                raise ValueError(f"{case['id']}: missing {marker}")
        (out / (case["id"] + ".html")).write_bytes(html)
        print(case["id"], len(html), hashlib.sha256(html).hexdigest(), flush=True)
    (out / "browser-cases.json").write_text(json.dumps(cases, ensure_ascii=False), encoding="utf8")
