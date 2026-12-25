// Accept the relative query links emitted by SDR without expanding route rights.
// Check the raw pathname before URL normalization so dot/encoded paths cannot bypass guards.
export function readReference(route,method,query){
 if(typeof route!=='string'||!route.startsWith('/')||route.startsWith('//')||/[\\#\u0000-\u0020]/.test(route))throw Error('INVALID_ARGUMENT');
 if(query!==undefined&&(!query||typeof query!=='object'||Array.isArray(query)))throw Error('INVALID_ARGUMENT');
 const at=route.indexOf('?');
 if(at<0)return {route,query};
 if(method!=='GET')throw Error('INVALID_ARGUMENT');
 return {route:route.slice(0,at),query:{...Object.fromEntries(new URLSearchParams(route.slice(at+1))),...query}};
}
