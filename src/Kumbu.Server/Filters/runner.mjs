// SPDX-License-Identifier: AGPL-3.0-or-later
// The import filters' runner (import filters spec §7.1): one filter, one process. Deno starts it with no permission but
// reading Pyodide's folder (the first argument), so neither Python nor this script can connect, write, read the
// environment or start anything. The job comes on stdin as JSON ({ code, params, types, input }); the filter's output
// goes to stdout. On a failure stdout stays empty, stderr holds one JSON line ({ type, line, message, traceback, printed },
// printed being the last 2,000 characters the filter printed before it) and the exit code is 2. DenoFilterRunner
// (DenoFilterRunner.cs) holds the limits and keeps the first 48 KB of stderr, so the line cuts the message to its start
// and the traceback, with everything the filter wrote to stderr, to its end.
const folder = Deno.args[0];
const job = JSON.parse(await new Response(Deno.stdin.readable).text());

const { loadPyodide } = await import(new URL(`file://${folder}/pyodide.mjs`).href);
const pyodide = await loadPyodide({ indexURL: `${folder}/`, stdout: () => {}, stderr: () => {} });
await pyodide.loadPackagesFromImports(job.code, { messageCallback: () => {}, errorCallback: () => {} });

const run = pyodide.runPython(`
import ast, datetime, inspect, io, json, sys, traceback

READ = {"number": float, "date": datetime.date.fromisoformat, "datetime": datetime.datetime.fromisoformat}

def printed(out):
    text = out.getvalue()
    return text if len(text) <= 2000 else "…" + text[-1999:]

def failed(kind, line, message, trace, out):
    if len(message) > 1024:
        message = message[:1023] + "…"
    if len(trace) > 4096:
        trace = "…" + trace[-4095:]
    return {"ok": False, "type": kind, "line": line, "message": message, "traceback": trace, "printed": printed(out)}

async def run(code, params_json, types_json, text):
    params = json.loads(params_json)
    for name, kind in json.loads(types_json).items():
        if params.get(name) is not None:
            params[name] = READ[kind](params[name])
    sys.stdin = io.StringIO(text)
    out, err = io.StringIO(), io.StringIO()
    sys.stdout, sys.stderr = out, err
    try:
        ran = eval(compile(code, "<filter>", "exec", flags=ast.PyCF_ALLOW_TOP_LEVEL_AWAIT), {"__name__": "__main__", "params": params})
        if inspect.iscoroutine(ran):
            await ran
    except SystemExit as e:
        if e.code not in (None, 0):
            return failed("SystemExit", None, str(e.code), err.getvalue(), out)
    except BaseException as e:
        line = e.lineno if isinstance(e, SyntaxError) and e.filename == "<filter>" else None
        for frame, lineno in traceback.walk_tb(e.__traceback__):
            if frame.f_code.co_filename == "<filter>":
                line = lineno
        return failed(type(e).__name__, line, str(e), err.getvalue() + "".join(traceback.format_exception(e)), out)
    finally:
        sys.stdout, sys.stderr = sys.__stdout__, sys.__stderr__
    return {"ok": True, "output": out.getvalue()}

run
`);

const result = (await run(job.code, JSON.stringify(job.params), JSON.stringify(job.types), job.input)).toJs({ dict_converter: Object.fromEntries });
if (result.ok) {
  await Deno.stdout.write(new TextEncoder().encode(result.output));
} else {
  delete result.ok;
  await Deno.stderr.write(new TextEncoder().encode(JSON.stringify(result) + "\n"));
  Deno.exit(2);
}
