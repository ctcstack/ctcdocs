/**
 * The site Worker of a Git project (ADR-038): the gate in front of the
 * pages and files its build made. A store project deploys `store/index.ts`.
 */
import { siteWorker } from './site.js';

export default siteWorker();
