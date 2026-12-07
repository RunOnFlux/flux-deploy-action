import * as core from '@actions/core';
import * as cloud from '@runonflux/flux-apps-sdk';
import { run } from './main.js';

await run({ core, cloud });
