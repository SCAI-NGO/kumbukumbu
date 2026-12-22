// SPDX-License-Identifier: AGPL-3.0-or-later
// The suite's language model (compose.e2e.yaml): an OpenAI-compatible endpoint, as the admin's own Ollama is, so AI
// actions run without a provider or a key. It answers every call with the note it was sent (between <note-…> and
// </note-…>), each "teh" made "the", in two streamed parts: deterministic, and a change the result view can show. A call
// that carries pictures is answered with what kind and how many they are.
import { createServer } from "node:http";

const send = (res, status, body) => {
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
};

createServer((req, res) => {
  if (req.method === "GET" && req.url === "/v1/models") return send(res, 200, { object: "list", data: [{ id: "e2e-fake", object: "model" }] });
  if (req.method !== "POST" || req.url !== "/v1/chat/completions") return send(res, 404, { error: "not found" });
  let raw = "";
  req.on("data", (chunk) => (raw += chunk));
  req.on("end", () => {
    const user = JSON.parse(raw).messages.find((m) => m.role === "user")?.content ?? "";
    const pictures = Array.isArray(user) ? user.filter((part) => part.type === "image_url") : [];
    const note = Array.isArray(user) ? "" : (/<(note-[0-9a-f]+)>\n([\s\S]*)\n<\/\1>/.exec(user)?.[2] ?? user);
    const answer = pictures.length ? `A pump, drawn in ${pictures.length} ${/^data:([^;]+)/.exec(pictures[0].image_url.url)?.[1]}.` : note.replaceAll("teh", "the");
    const half = Math.ceil(answer.length / 2);
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const chunk = (body) => res.write(`data: ${JSON.stringify(body)}\n\n`);
    chunk({ choices: [{ index: 0, delta: { content: answer.slice(0, half) } }] });
    chunk({ choices: [{ index: 0, delta: { content: answer.slice(half) }, finish_reason: "stop" }] });
    chunk({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 10 } });
    res.end("data: [DONE]\n\n");
  });
}).listen(11434, "0.0.0.0", () => console.log("fake-llm on 11434"));
