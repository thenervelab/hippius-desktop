/**
 * The ground of every screen outside the app: sign in, the sign-in callback
 * and the first-run tour. One picture for all three, so moving between them
 * never changes the page behind. The flat colour under it is what shows until
 * the picture is decoded, close to it in both themes.
 */
export const AUTH_BACKDROP_CLASS =
  "bg-drive-shell bg-cover bg-center bg-no-repeat bg-[url('/logged-out-app-background.png')] dark:bg-[url('/logged-out-app-background-dark.png')]";
