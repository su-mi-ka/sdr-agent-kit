// 2026-10-16: refuse oversized reads before delivery cursors advance.
// Never silently truncate a directive, a delta or an operation receipt.
export function boundedRead(result, limit = 8192) {
 const bytes = Buffer.byteLength(JSON.stringify(result.data));
 if (bytes <= limit) return result;
 return {isError:true, data:{error:'READ_OUTPUT_BUDGET_EXCEEDED', original_bytes:bytes,
   limit_bytes:limit, delivered:false, checkpoint_advanced:false,
   retry:'Use a narrower classified detail route or a smaller page. No data was delivered.'}};
}

export function readBudget(env = process.env) {
 const limit = Number(env.SDR_MAX_READ_BYTES || 8192);
 if (!Number.isSafeInteger(limit) || limit < 512 || limit > 1048576) throw Error('INVALID_READ_BUDGET');
 return limit;
}
