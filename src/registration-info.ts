/**
 * Where `<authstack-callback>` leaves the address and name of a person who has to register, for
 * `<authstack-register>` to read once.
 *
 * The backend reveals them in the first answer for a registration only, which the callback gets, so
 * the register page cannot ask again. The entry holds no credential: the registration's state is not
 * kept anywhere (it travels in the URL fragment of the register page and into memory), and a page that
 * is refreshed after the entry has been read starts the sign-in again.
 */
export const REGISTRATION_INFO_KEY = 'authstack_reg_info';
