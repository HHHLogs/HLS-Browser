import { parentPort, workerData } from "node:worker_threads";
import { compile } from "./filters";

// Compiling takes seconds. Here it does not hold up the windows.
parentPort!.postMessage(compile(workerData as string[]));
