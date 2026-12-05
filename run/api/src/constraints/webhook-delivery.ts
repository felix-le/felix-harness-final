// J12 adds no constraints. Importing the worker here registers its start/stop hooks (this folder is loaded by buildApp).
import '../webhooks/worker.js';
import type { ConstraintMap } from '../constraints.js';

const map: ConstraintMap = {};
export default map;
