#!/usr/bin/env node
import { createCli, defaultDeps } from "./cli.js";

createCli(defaultDeps).parse();
