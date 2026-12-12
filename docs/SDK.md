# argos-memory SDK

Sealed, post-quantum memory for any AI agent. ML-KEM-768, ML-DSA-65, AES-256-GCM, semantic recall on your machine.

```bash
npm i https://argosmemory.tech/sdk/argos-memory.tgz
```

```js
import { connect } from "argos-memory";

const memory = connect({ key: process.env.VAULT_KEY }); // agent key from argosmemory.tech

await memory.remember("The user is allergic to peanuts", { pin: true });
await memory.remember("Hotel door code is 4471", { ttlDays: 3 });

const hits = await memory.recall("what food should I avoid?");
// [{ id, text, tags, author, createdAt, signed: true, pinned: true, expiresAt, score }]
```

Decryption, embeddings (all-MiniLM-L6-v2, int8 ONNX on WebAssembly) and search all run on this machine. The model is downloaded once from argosmemory.tech, checked against pinned SHA-256 hashes and cached in `~/.cache/argos`. The server only stores ciphertext.

## API

| Method | |
|---|---|
| `recall(query, { limit, tag })` | Search by meaning and keywords, best first |
| `remember(text, { tags, pin, ttlDays })` | Seal, sign (ML-DSA-65) and store |
| `recent(limit)` | Latest memories, pinned first |
| `pin(id, pinned)` | Pin or unpin |
| `expire(id, ttlDays)` | Set a lifetime; the server deletes the ciphertext when it ends |
| `forget(id)` | Delete |
| `info()` | Vault, key label, scope, key version |
| `tools()` | Tool definitions with JSON Schema + `execute`, for function calling |

## Function calling

```js
const tools = memory.tools(); // recall, remember, forget

// OpenAI
const openaiTools = tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));

// Anthropic
const anthropicTools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));

// then run the call the model asked for
const result = await tools.find((t) => t.name === call.name).execute(call.arguments);
```

MIT
