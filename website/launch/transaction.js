import {prepareLaunch} from '../../sdk/index.mjs';

export function prepareWebsiteLaunch(provider, factory, request) {
  return prepareLaunch(provider, factory, request, 'wellspring');
}
