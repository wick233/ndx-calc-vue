import { handlePlans } from '../../../server/plans-api.js';

export function onRequest({ request, env }) {
  return handlePlans(request, env);
}
