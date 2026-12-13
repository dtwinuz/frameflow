// firebase-functions o'rnida: httpsCallable → POST /api/fn/<nom>.
import {post} from './net.js';

export const getFunctions = (app, region) => ({app, region});
export const httpsCallable = (functions, name) => async data => ({data: (await post('/api/fn/' + encodeURIComponent(name), {data})).result});
