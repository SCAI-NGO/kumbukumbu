# SPDX-License-Identifier: AGPL-3.0-or-later
"""Kumbu² for Python blocks: read the vault, read-only.

Every read is a coroutine: ``df = await kumbu.table("^sales")``. Paths are vault paths (``/Work/Data/run.csv``); a
relative path is relative to the note's folder. ``kumbu.show(df)`` shows a DataFrame as a table in the output.
"""

import builtins as _builtins
import datetime as _dt
import inspect as _ins
import io as _io
import json as _json
import keyword as _keyword
import linecache as _linecache
import math as _math
import numbers as _numbers
import re as _re
import sys as _sys
import traceback as _traceback
import types as _pytypes

import _kumbu_host
import pandas as _pd
from pandas.api import types as _types
from pyodide.code import eval_code_async as _eval
from pyodide.ffi import to_js as _to_js

__all__ = ["note_path", "frontmatter", "table", "tables", "note", "query", "csv", "file", "use", "show",
           "NotFound", "NotAllowed", "TooLarge", "QueryFailed"]

note_path = ""
frontmatter = {}


class NotFound(Exception):
    """No note, file or table by that name."""


class NotAllowed(Exception):
    """You may not read that note or file."""


class TooLarge(Exception):
    """A file over 50 MB or a query over 100,000 rows."""


class QueryFailed(Exception):
    """The query engine's message and position."""


_errors = {"NotFound": NotFound, "NotAllowed": NotAllowed, "TooLarge": TooLarge, "QueryFailed": QueryFailed}


async def _call(name, args):
    answer = await _kumbu_host.call(name, _json.dumps(args))
    tag = answer[0]
    if tag == "error":
        raise _errors.get(answer[1], TypeError)(answer[2])
    if tag == "bytes":
        return answer[1].to_bytes()
    return _json.loads(answer[1])


def _missing(v):
    return v is None or v is _pd.NA or v is _pd.NaT or (isinstance(v, float) and v != v)


def _series(column):
    name, kind, values = column["name"], column["kind"], column["values"]
    if kind == "number":
        # The page sends NaN and the infinities as text, which JSON has no word for.
        values = [_math.nan if v is None else float(v) if isinstance(v, str) else v for v in values]
        return _pd.Series(values, name=name, dtype=None if values else "float64")
    if kind == "date":
        series = _pd.Series(values, name=name, dtype=object)
        for options in ({}, {"utc": True}):
            try:
                return _pd.to_datetime(series, format="ISO8601", **options)
            except (ValueError, TypeError):
                pass
        return series
    if kind == "bool":
        return _pd.Series(values, name=name, dtype="boolean")
    return _pd.Series(values, name=name, dtype=object)


def _dataframe(frame):
    df = _pd.DataFrame({c["name"]: _series(c) for c in frame["columns"]})
    index = frame.get("index")
    if index is not None and index in df.columns:
        df = df.set_index(index)
    return df


async def table(ref=0, note=None):
    """A table of this note (or of ``note``) as a DataFrame: ``ref`` its index (0 the first) or its ``"^block-id"``."""
    args = {"ref": ref}
    if note is not None:
        args["note"] = note
    return _dataframe(await _call("table", args))


async def tables(note=None):
    """Every table of this note (or of ``note``), a list of DataFrames."""
    return [_dataframe(f) for f in await _call("tables", {} if note is None else {"note": note})]


class Note:
    """Another note: its ``path``, ``frontmatter`` (a dict), ``text`` (Markdown without front matter)."""

    def __init__(self, path, frontmatter, text):
        self.path = path
        self.frontmatter = frontmatter
        self.text = text

    async def table(self, ref=0):
        return await table(ref, note=self.path)

    async def tables(self):
        return await tables(note=self.path)

    def __repr__(self):
        return f"<Note {self.path}>"


async def note(path):
    """Another note by its path."""
    answer = await _call("note", {"path": path})
    return Note(answer["path"], answer["frontmatter"], answer["text"])


def _arg(name, value):
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, _numbers.Integral):
        return str(int(value))
    if isinstance(value, _numbers.Real):
        return repr(float(value))
    if isinstance(value, (_dt.date, _dt.datetime)):
        return value.isoformat()
    raise TypeError(f"Query argument {name} must be a str, int, float, bool, date or datetime, or a list of them")


async def query(path, view=None, **args):
    """Runs a named query with its parameters as keyword arguments: a DataFrame of the view's columns plus file.path."""
    params = {k: [_arg(k, x) for x in v] if isinstance(v, (list, tuple)) else _arg(k, v) for k, v in args.items()}
    request = {"path": path, "args": params}
    if view is not None:
        request["view"] = view
    return _dataframe(await _call("query", request))


async def file(path):
    """A file of the vault as bytes."""
    return await _call("file", {"path": path})


async def csv(path, **options):
    """A CSV file of the vault read with ``pandas.read_csv``, its options passed on (``sep=";"``, ``decimal=","``)."""
    return _pd.read_csv(_io.BytesIO(await file(path)), **options)


# The modules use() made, by name: only these may it replace (Python read mode spec §5).
_used = set()


async def use(path, name=None):
    """A ``.py`` file of the vault as a module: ``helpers = await kumbu.use("lib/helpers.py")``, after which
    ``import helpers`` works too. Its name is the file's (or ``name``); a later use reads the file again, so a change
    to it counts. It runs as a block does, reading what you may read and nothing else."""
    if not isinstance(path, str) or not path.lower().endswith(".py"):
        raise ValueError(f"kumbu.use takes a .py file, not {path!r}")
    if name is None:
        name = path.rsplit("/", 1)[-1][:-3]
    if not isinstance(name, str) or not name.isidentifier() or _keyword.iskeyword(name):
        raise ValueError(f"{name!r} can't be a module's name: name it with name=")
    if name in _sys.modules and name not in _used:
        raise ValueError(f"A module named {name} is already loaded: name the file's module another way with name=")
    source = (await file(path)).decode("utf-8")
    await _kumbu_host.packages(source)
    filename = f"<vault {path}>"
    _linecache.cache[filename] = (len(source), None, source.splitlines(True), filename)
    module = _pytypes.ModuleType(name)
    module.__file__ = filename
    module.__dict__["kumbu"] = _sys.modules[__name__]
    exec(compile(source, filename, "exec"), module.__dict__)
    _sys.modules[name] = module
    _used.add(name)
    return module


# What the block shows (spec §5.2).
ROWS, COLUMNS, FIGURES, TEXT = 1000, 50, 20, 1024 * 1024
# A figure's text, shown under it and written by Keep output; the page cuts it there too.
ALT = 300
CUT = "Output cut after 1 MB"


def _cell(kind, v):
    if _missing(v):
        return None
    if kind == "number":
        # JSON has no word for the infinities: sent as JavaScript writes them, and read back by the page.
        return v if _math.isfinite(v) else "Infinity" if v > 0 else "-Infinity"
    if kind == "date":
        return v.isoformat()
    if kind == "bool":
        return bool(v)
    return str(v)


def _column(name, series):
    if _types.is_bool_dtype(series):
        kind = "bool"
    elif _types.is_numeric_dtype(series) and not _types.is_complex_dtype(series):
        kind = "number"
    elif _types.is_datetime64_any_dtype(series):
        kind = "date"
    else:
        kind = "text"
    return {"name": name, "kind": kind, "values": [_cell(kind, v) for v in series.tolist()]}


def _shown(obj):
    df = obj.to_frame() if isinstance(obj, _pd.Series) else obj
    total = len(df)
    df = df.iloc[:ROWS]
    frame = {}
    idx = df.index
    if not (isinstance(idx, _pd.RangeIndex) and idx.start == 0 and idx.step == 1 and idx.name is None):
        df = df.reset_index(allow_duplicates=True)
        if idx.nlevels == 1:
            frame["index"] = str(df.columns[0])
    columns = len(df.columns)
    df = df.iloc[:, :COLUMNS]
    frame["columns"] = [_column(str(name), df.iloc[:, i]) for i, name in enumerate(df.columns)]
    return frame, total, columns


def show(obj):
    """Shows a DataFrame or Series as a table in the block's output."""
    if not isinstance(obj, (_pd.DataFrame, _pd.Series)):
        raise TypeError("kumbu.show takes a DataFrame or a Series")
    frame, total, columns = _shown(obj)
    _kumbu_host.table(_json.dumps(frame, allow_nan=False), total, columns)


def _alt(n, fig):
    parts = []
    if getattr(fig, "_suptitle", None) is not None and fig._suptitle.get_text():
        parts.append(fig._suptitle.get_text())
    else:
        for ax in fig.get_axes():
            title = ax.get_title()
            labels = [f"{a}: {t}" for a, t in (("x", ax.get_xlabel()), ("y", ax.get_ylabel())) if t]
            if title and labels:
                parts.append(f"{title} ({', '.join(labels)})")
            elif title or labels:
                parts.append(title or ", ".join(labels))
    alt = f"Figure {n}: {'; '.join(parts)}" if parts else f"Figure {n} of the block, without a title"
    return alt[:ALT]


def _figures():
    plt = _sys.modules.get("matplotlib.pyplot")
    if plt is None:
        return
    try:
        for n, number in enumerate(plt.get_fignums()[:FIGURES], start=1):
            fig = plt.figure(number)
            buffer = _io.BytesIO()
            fig.savefig(buffer, format="png", dpi=fig.dpi * 2)
            _kumbu_host.figure(_to_js(buffer.getvalue()), _alt(n, fig))
    finally:
        plt.close("all")


def _traceback_of(e):
    # From the block's own first frame: the frames of the machinery that ran it say nothing about the block.
    tb = e.__traceback__
    while tb is not None and tb.tb_frame.f_code.co_filename != "<block>":
        tb = tb.tb_next
    return "".join(_traceback.format_exception(type(e), e, tb))


def _cut(text):
    data = text.encode("utf-8")
    return text if len(data) <= TEXT else data[:TEXT].decode("utf-8", "ignore") + "\n" + CUT


_globals = {"__name__": "__main__", "__builtins__": __builtins__, "kumbu": _sys.modules[__name__]}


async def _run(code, path, front):
    """Runs a block in the note's namespace, then sends its last expression's value and its figures."""
    global note_path, frontmatter
    note_path = path
    frontmatter = _json.loads(front)
    _linecache.cache["<block>"] = (len(code), None, code.splitlines(True), "<block>")
    try:
        result = await _eval(code, globals=_globals, filename="<block>")
        if isinstance(result, (_pd.DataFrame, _pd.Series)):
            show(result)
        elif result is not None:
            _kumbu_host.value(_cut(repr(result)))
    except BaseException as e:  # noqa: BLE001 - every failure of the block, SystemExit and KeyboardInterrupt too, is its output
        _kumbu_host.error(_cut(_traceback_of(e)))
    try:
        _figures()
    except Exception as e:  # noqa: BLE001
        _kumbu_host.error(_cut(_traceback_of(e)))


# What the page asks of the session while it is idle (Python session tools spec §3, ADR 0109): completions, the
# variables, a frame's first rows. Nothing here runs a block's code but what reading an attribute or a frame's size runs.
_ITEMS = 500
_DETAIL = 200
_HEAD = 10
_NAME = r"[A-Za-z_]\w*"
_PATH = rf"{_NAME}(?:\.{_NAME})*"


def _resolve(path):
    first, *rest = path.split(".")
    obj = _globals[first] if first in _globals else getattr(_builtins, first)
    for name in rest:
        obj = getattr(obj, name)
    return obj


def _kind(obj):
    if isinstance(obj, _pytypes.ModuleType):
        return "namespace"
    if isinstance(obj, type):
        return "class"
    if callable(obj):
        return "function"
    return "variable"


def _detail(obj, kind):
    if kind in ("function", "method", "class"):
        try:
            return str(_ins.signature(obj))[:_DETAIL]
        except (TypeError, ValueError):
            return ""
    if kind == "namespace":
        return "module"
    return type(obj).__name__


def _members(obj, prefix):
    names = getattr(obj, "__all__", None) if isinstance(obj, _pytypes.ModuleType) and not prefix.startswith("_") else None
    if not isinstance(names, (list, tuple)):
        names = dir(obj)
    out = []
    for name in names:
        if not isinstance(name, str) or not name.startswith(prefix) or (name.startswith("_") and not prefix.startswith("_")):
            continue
        # A property is named, not read: reading it could run anything.
        if isinstance(_ins.getattr_static(obj, name, None), property):
            out.append([name, "property", ""])
            continue
        try:
            value = getattr(obj, name)
        except Exception:  # noqa: BLE001 - an attribute that fails to read is left out
            continue
        kind = _kind(value)
        if kind == "function" and not isinstance(obj, _pytypes.ModuleType):
            kind = "method"
        out.append([name, kind, _detail(value, kind)])
        if len(out) >= _ITEMS:
            break
    return out


def _complete(before):
    """Completions for the text before the caret on its line: modules after ``import``, a frame's columns or a dict's
    keys after ``name["``, attributes after ``name.``, else the session's names, the builtins and the keywords."""
    m = _re.match(r"\s*(?:import|from)\s+(\w*)$", before)
    if m:
        # The modules loaded, and scipy, which loads on import (ADR 0108).
        names = {n.split(".")[0] for n in _sys.modules} | {"scipy"}
        return [[n, "namespace", "module"] for n in sorted(names) if n.startswith(m.group(1)) and not n.startswith("_")][:_ITEMS]
    m = _re.search(rf"({_PATH})\[([\"'])([^\"']*)$", before)
    if m:
        obj = _resolve(m.group(1))
        if isinstance(obj, _pd.DataFrame):
            keys, detail = [str(c) for c in obj.columns], "column"
        elif isinstance(obj, dict):
            keys, detail = [k for k in obj if isinstance(k, str)], "key"
        else:
            return []
        return [[k, "constant", detail] for k in keys if k.startswith(m.group(3))][:_ITEMS]
    m = _re.search(rf"({_PATH})\.(\w*)$", before)
    if m:
        return _members(_resolve(m.group(1)), m.group(2))
    prefix = _re.search(r"(?<![\w.])(\w*)$", before).group(1)
    out = [[k, "keyword", "keyword"] for k in _keyword.kwlist if k.startswith(prefix)]
    seen = set()
    for source in (_globals, vars(_builtins)):
        for name, value in source.items():
            if name in seen or not name.startswith(prefix) or (name.startswith("_") and not prefix.startswith("_")):
                continue
            seen.add(name)
            kind = _kind(value)
            out.append([name, kind, _detail(value, kind)])
    return out[:_ITEMS]


def _size(v):
    if isinstance(v, _pd.DataFrame):
        return int(v.memory_usage(index=True).sum())
    if isinstance(v, _pd.Series):
        return int(v.memory_usage(index=True))
    nbytes = getattr(v, "nbytes", None)
    return int(nbytes) if isinstance(nbytes, _numbers.Integral) else _sys.getsizeof(v)


def _variables():
    """The session's variables by name: not modules, classes, functions or names starting with _."""
    out = []
    for name, v in sorted(_globals.items()):
        if name.startswith("_") or name == "kumbu" or isinstance(v, (_pytypes.ModuleType, type)) or (callable(v) and not hasattr(v, "shape")):
            continue
        shape = getattr(v, "shape", None)
        if isinstance(shape, tuple) and all(isinstance(n, _numbers.Integral) for n in shape):
            shape = [int(n) for n in shape]
        elif isinstance(v, (list, tuple, dict, set, frozenset, str, bytes)):
            shape = [len(v)]
        else:
            shape = None
        dtype = getattr(v, "dtype", None)
        kind = type(v).__name__ + (f" ({dtype})" if dtype is not None and not isinstance(v, _pd.DataFrame) else "")
        plain = isinstance(v, (_numbers.Number, str, bytes, bool, _dt.date, _dt.time, _dt.timedelta)) or v is None
        out.append({"name": name, "type": kind, "shape": shape, "size": _size(v), "value": repr(v)[:_DETAIL] if plain else "",
                    "frame": isinstance(v, (_pd.DataFrame, _pd.Series))})
        if len(out) >= _ITEMS:
            break
    return out


def _head(name):
    v = _globals.get(name)
    if not isinstance(v, (_pd.DataFrame, _pd.Series)):
        return None
    frame, _, columns = _shown(v.head(_HEAD))
    return {"frame": frame, "total": len(v), "totalColumns": columns}


def _inspect(what, args):
    """The page's question as JSON in, its answer as JSON out; null where it can't be answered."""
    args = _json.loads(args)
    try:
        if what == "complete":
            result = _complete(str(args["before"])[-1000:])
        elif what == "variables":
            result = _variables()
        elif what == "head":
            result = _head(str(args["name"]))
        else:
            result = None
        return _json.dumps(result, allow_nan=False, default=str)
    except Exception:  # noqa: BLE001 - a question that fails is answered with nothing
        return "null"


def _start():
    import matplotlib

    matplotlib.use("agg")
    import matplotlib.pyplot as plt

    # Figures are sent after the run; show() has nothing to do.
    plt.show = lambda *args, **kwargs: None
