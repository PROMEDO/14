/**
 * Platform-wide fixed identities. Kept in a dependency-free module so any
 * server file (including auth.ts) can import them without import cycles.
 */

/** Phone of the platform owner account (acc_admin_owner). */
export const PRIMARY_PLATFORM_OWNER_PHONE = '07711448594';

/** Phone of the protected Cap Burger demo/manager account; also the default support WhatsApp. */
export const CAP_BURGER_ACCOUNT_PHONE = '07724799679';
