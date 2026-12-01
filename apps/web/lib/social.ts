/**
 * Official STEWRA links. Change them here (or with the env var) and the whole site updates.
 */
export const X_URL = process.env.NEXT_PUBLIC_X_URL || "https://x.com/stewradotxyz";

/** $STEWRA contract address on Elysium. Empty = "announced soon" state on the homepage. */
export const STEWRA_CA = process.env.NEXT_PUBLIC_STEWRA_TOKEN_ADDRESS || "0xb74a5353867ce8d8e667538e76a149d22e8630d1";

/** Where people buy $STEWRA (DEX / launchpad link). Empty = button shows "Opening soon". */
export const BUY_STEWRA_URL = process.env.NEXT_PUBLIC_BUY_STEWRA_URL || "";
