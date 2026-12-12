// Builds the MCP package (public/mcp/<name>-mcp.tgz) and the browser SDK (public/js/client.js). ~1 s.
import { build } from "esbuild";
import { readFileSync, writeFileSync, mkdirSync, existsSync, renameSync, rmSync, readdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { execSync } from "node:child_process";

const conf = Object.fromEntries(readFileSync("project.conf", "utf8").split(/\r?\n/).filter((l) => l.includes("=")).map((l) => l.split("=").map((s) => s.trim())));
const low = conf.NAME.toLowerCase();
const BRAND = conf.NAME.toUpperCase();
const url = conf.DOMAIN ? "https://" + conf.DOMAIN : (existsSync(".site-url") ? readFileSync(".site-url", "utf8").trim() : "");

mkdirSync("public/mcp", { recursive: true }); mkdirSync("public/js", { recursive: true }); mkdirSync("build/mcp", { recursive: true });
const r = await build({ entryPoints: ["mcp/server.mjs"], bundle: true, platform: "node", format: "esm", target: "node18", write: false, minify: true, legalComments: "none",
  banner: { js: "#!/usr/bin/env node\nimport { createRequire as __cr } from \"node:module\"; const require = __cr(import.meta.url); process.noDeprecation = true;" } });
const code = r.outputFiles[0].text.replaceAll("__BRAND__", BRAND).replaceAll("__URL__", url);
writeFileSync("build/mcp/server.mjs", code);
writeFileSync("public/mcp/server.mjs", code);
writeFileSync("build/mcp/package.json", JSON.stringify({ name: low + "-mcp", version: "4.0.0", type: "module", description: BRAND + " sealed memory MCP server", bin: { [low + "-mcp"]: "server.mjs" }, files: ["server.mjs"], license: "MIT", engines: { node: ">=18" } }, null, 1));
const out = execSync("npm pack --silent --pack-destination ../../public/mcp", { cwd: "build/mcp" }).toString().trim().split("\n").pop();
// content-hashed name: npx caches by URL, so every new build gets a new URL
const MCP = `${low}-mcp-${createHash("sha256").update(code).digest("hex").slice(0, 10)}.tgz`;
for (const f of readdirSync("public/mcp")) if (f.endsWith(".tgz") && f !== out) rmSync("public/mcp/" + f);
renameSync(`public/mcp/${out}`, `public/mcp/${MCP}`);

// site: CA from project.conf (empty = "launching soon")
const CA = /^(0x[0-9a-fA-F]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/.test(conf.CA || "") ? conf.CA : "__CA__";
writeFileSync("public/index.html", readFileSync("site/index.html", "utf8").replaceAll("__CA__", CA).replaceAll("__MCP__", MCP));
writeFileSync("public/favicon.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><rect width="100" height="100" rx="22" fill="#BF433F"/><g transform="translate(15 15) scale(.0875)"><path fill="#F3EBDD" transform="translate(36 3)" d="M403 0 391 25 391 27 388 32 388 34 386 37 386 39 384 42 384 44 378 57 377 62 372 73 372 75 371 76 371 78 370 79 370 81 369 82 369 84 368 85 368 87 367 88 367 90 359 112 359 115 358 116 358 118 356 122 356 125 354 129 354 132 352 136 352 139 351 140 351 143 350 144 350 147 347 155 347 159 346 160 346 163 345 164 345 167 343 172 343 176 342 177 342 181 340 186 339 196 338 197 338 201 337 202 337 207 336 208 336 212 335 213 335 219 334 220 333 232 332 233 332 240 331 241 330 258 329 259 328 279 327 280 321 271 316 261 314 259 304 240 302 238 273 182 273 180 268 171 268 169 264 162 264 160 260 152 253 129 252 171 253 172 253 189 254 190 254 200 255 201 255 209 256 210 257 223 258 224 259 235 260 236 261 245 262 246 262 249 263 250 266 265 268 269 268 272 269 273 274 290 276 293 277 298 281 306 280 308 276 305 267 301 265 299 236 284 234 282 216 273 214 271 207 268 205 266 196 262 194 260 171 248 164 243 159 241 157 239 136 228 124 220 119 218 117 216 104 209 99 205 91 201 86 197 83 196 78 192 75 191 63 183 60 180 53 176 39 165 47 177 65 201 81 220 81 221 99 241 99 242 107 250 107 251 120 264 120 265 150 295 151 295 163 307 164 307 180 322 181 322 186 327 187 327 191 331 192 331 196 335 197 335 201 339 202 339 206 343 222 355 242 368 243 370 242 371 187 371 186 370 159 370 158 369 142 369 141 368 129 368 128 367 119 367 118 366 103 365 102 364 91 363 90 362 87 362 86 361 76 359 88 367 101 374 103 376 112 380 114 382 132 391 134 391 141 395 143 395 148 398 150 398 163 404 165 404 166 405 171 406 174 408 180 409 190 413 201 415 205 417 209 417 214 419 218 419 219 420 223 420 224 421 229 421 230 422 243 423 244 424 238 429 235 430 220 440 217 441 215 443 212 444 210 446 192 456 187 460 184 461 182 463 179 464 177 466 174 467 157 478 152 480 150 482 147 483 130 494 125 496 118 501 113 503 106 508 87 518 85 520 78 523 76 525 69 528 67 530 56 535 54 537 16 556 14 556 7 560 0 562 17 561 18 560 27 560 28 559 35 559 36 558 56 556 57 555 62 555 63 554 69 554 70 553 74 553 75 552 80 552 81 551 86 551 91 549 101 548 106 546 110 546 115 544 119 544 120 543 123 543 124 542 127 542 128 541 131 541 132 540 135 540 136 539 151 536 155 534 158 534 162 532 172 530 185 525 188 525 189 524 194 523 197 521 199 521 200 520 211 517 214 515 219 514 222 512 224 512 227 510 229 510 232 508 234 508 237 506 244 504 249 501 251 501 278 488 279 490 276 496 274 498 264 517 262 519 261 522 259 524 258 527 256 529 254 534 250 539 246 547 242 552 241 555 216 592 199 613 199 614 186 627 187 627 222 608 246 592 262 579 267 576 280 564 281 564 308 537 308 536 315 529 323 518 327 515 328 516 329 608 330 609 330 725 329 726 329 752 328 753 327 779 326 780 326 788 325 789 325 794 324 795 336 770 336 768 339 763 339 761 341 758 341 756 343 753 343 751 349 738 350 733 352 730 354 722 356 719 356 717 357 716 357 714 358 713 358 711 359 710 359 708 360 707 360 705 368 683 370 673 371 672 371 670 373 666 373 663 375 659 375 656 376 655 376 652 377 651 377 648 378 647 378 644 379 643 379 640 380 639 380 636 381 635 381 632 383 627 383 623 385 618 385 614 386 613 386 609 387 608 388 599 389 598 389 594 390 593 390 588 391 587 391 583 392 582 392 576 393 575 394 562 395 561 395 555 396 554 396 546 397 545 397 536 398 535 399 516 400 515 406 524 411 534 413 536 423 555 425 557 454 613 454 615 459 624 459 626 467 643 474 666 475 625 474 624 474 606 473 605 473 595 472 594 472 586 471 585 470 572 469 571 468 560 467 559 467 555 465 550 465 546 464 545 461 530 459 526 459 523 458 522 453 505 451 502 450 497 446 489 447 487 453 491 460 494 462 496 473 501 475 503 482 506 484 508 502 517 504 519 522 528 524 530 531 533 533 535 540 538 542 540 556 547 558 549 563 551 565 553 570 555 572 557 591 567 598 572 603 574 605 576 608 577 610 579 628 589 633 593 641 597 649 603 652 604 667 614 670 617 674 619 688 630 679 618 677 614 662 594 646 575 646 574 628 554 628 553 620 545 620 544 607 531 607 530 576 499 575 499 563 487 562 487 547 473 546 473 525 455 505 440 501 438 498 435 485 427 484 425 485 424 540 424 541 425 568 425 569 426 585 426 586 427 598 427 599 428 608 428 609 429 624 430 625 431 636 432 637 433 641 433 642 434 645 434 646 435 651 436 639 428 636 427 631 423 617 416 615 414 593 403 591 403 584 399 582 399 572 394 567 393 564 391 556 389 550 386 547 386 546 385 544 385 537 382 530 381 526 379 518 378 517 377 509 376 508 375 504 375 503 374 491 373 490 372 484 372 483 371 486 368 489 367 494 363 507 356 512 352 515 351 517 349 520 348 522 346 540 336 545 332 548 331 560 323 565 321 567 319 570 318 572 316 575 315 592 304 597 302 604 297 609 295 616 290 621 288 628 283 635 280 642 275 671 260 673 258 711 239 713 239 720 235 727 233 710 234 709 235 701 235 700 236 692 236 691 237 685 237 684 238 664 240 663 241 659 241 658 242 653 242 652 243 647 243 646 244 642 244 641 245 637 245 636 246 626 247 621 249 617 249 612 251 608 251 607 252 604 252 603 253 600 253 599 254 596 254 595 255 592 255 591 256 576 259 575 260 569 261 565 263 562 263 555 266 552 266 551 267 519 277 516 279 508 281 505 283 503 283 500 285 498 285 495 287 493 287 490 289 483 291 478 294 476 294 448 308 447 306 449 304 460 283 462 281 467 271 477 256 481 248 485 243 486 240 508 207 514 200 516 196 520 192 528 181 541 168 526 175 524 177 517 180 515 182 510 184 505 188 502 189 481 203 465 215 461 219 460 219 454 225 446 231 418 259 418 260 412 266 412 267 400 281 399 280 398 188 397 187 397 70 398 69 398 43 399 42 399 27 400 26 401 7 402 6 402 1ZM278 488 279 487 280 488 279 489Z"/></g></svg>`);

// SDK: one self-contained ESM file, no dependencies (public/sdk/argos-memory.tgz)
mkdirSync("build/sdk", { recursive: true }); mkdirSync("public/sdk", { recursive: true });
const sdk = await build({ entryPoints: ["sdk/index.mjs"], bundle: true, platform: "neutral", mainFields: ["module", "main"], conditions: ["import", "default"], format: "esm", target: "es2022", minify: true, legalComments: "none", write: false, external: ["node:*"] });
writeFileSync("build/sdk/index.mjs", sdk.outputFiles[0].text.replaceAll("__URL__", url || "https://" + low + "memory.tech"));
writeFileSync("build/sdk/README.md", readFileSync("sdk/README.md", "utf8"));
writeFileSync("build/sdk/package.json", JSON.stringify({ name: low + "-memory", version: "4.0.0", type: "module", description: BRAND + " sealed post-quantum memory for AI agents: semantic recall, ML-KEM-768, ML-DSA-65, AES-256-GCM", main: "index.mjs", exports: { ".": "./index.mjs" }, files: ["index.mjs", "README.md"], license: "MIT", engines: { node: ">=18" } }, null, 1));
const sdkOut = execSync("npm pack --silent --pack-destination ../../public/sdk", { cwd: "build/sdk" }).toString().trim().split("\n").pop();
renameSync(`public/sdk/${sdkOut}`, `public/sdk/${low}-memory.tgz`);

// embedding model files (public/models): fetched once from the ARGOS site if missing, checked against the SHA-256 pins
mkdirSync("public/models", { recursive: true });
{
  const { MODEL_FILES } = await import("./shared/embed.js");
  for (const k of ["model", "tokenizer"]) {
    const f = "public" + MODEL_FILES[k].path;
    if (existsSync(f) && createHash("sha256").update(readFileSync(f)).digest("hex") === MODEL_FILES[k].sha256) continue;
    const r = await fetch("https://argosmemory.tech" + MODEL_FILES[k].path);
    const b = Buffer.from(await r.arrayBuffer());
    if (createHash("sha256").update(b).digest("hex") !== MODEL_FILES[k].sha256) throw new Error(f + ": SHA-256 mismatch");
    writeFileSync(f, b);
  }
}
// WASM runtime for the embedding model, from the pinned onnxruntime-web (hash checked by shared/embed.js)
writeFileSync("public/models/ort.wasm", readFileSync("node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm"));

// semantic recall engine for the site (loaded on demand: onnxruntime-web WASM + tokenizer, model files under /models)
await build({ entryPoints: ["shared/embed.js"], bundle: true, platform: "browser", format: "esm", target: "es2020", minify: true, outfile: "public/js/embed.js", legalComments: "none" });
await build({ entryPoints: ["shared/client.js"], bundle: true, platform: "browser", format: "esm", target: "es2020", minify: true, outfile: "public/js/client.js", legalComments: "none" });
console.log(`built: /mcp/${MCP}, /js/client.js (brand ${BRAND}, url ${url || "none yet"})`);
