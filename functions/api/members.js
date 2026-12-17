import { memberSnapshotResponse } from '../../shared/site/member-response.mjs';
export const onRequestGet = ({ env }) => memberSnapshotResponse(env);
