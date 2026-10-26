import * as core from '@actions/core';
import * as cloud from '@runonflux/flux-cloud';
import { run } from './main.js';

await run({ core, cloud });
