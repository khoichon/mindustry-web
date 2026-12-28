# Known Issues

Read this file **before** creating an issue to check if it is already here.

## Online mode
- **Safari crashes with `java.lang.NullPointerException` when loading fonts:** We are well aware of the issue, which is caused by Safari implementing a different API which does not work with the current implementation, but this will be fixed once this repository gets a stable release. If this hapens, using Chrome is a better idea.

- **Minimap does not work:** I know this is an issue, we are currently investigating the issue of it. However, this is low on our priority list.

- **Save/Load from file is bugged and does not work properly:** This is highest in our priority list, but do be patient!

- **Some mods will make the game crash during initialisation:** Mods are not supported, as this build is still very experimental. Maybe in the future.

## Offline mode
- **"This is a Java mod, so it needs a mod build":** The offline game is compiled ahead of time and can't run code from a mod you import. Mods made only of JSON/HJSON, sprites, sounds and maps work; Java and Kotlin mods (`.jar`) are refused, and the scripts of JavaScript mods are skipped. To play with a Java or JavaScript mod, make a copy of the game that includes it: fork this repository, open the Actions tab, run "Mod build" with links to the mods' `.jar` or `.zip` files, and download the result. Mods that use features browsers don't have will fail to build.
- **"Use a proxy?":** Browsers don't let the game read from every web site, so some mods and mod downloads can't connect by themselves. The game offers to send that request through a proxy server instead. Its owner can see your IP address and which site you connect to, and with addresses that start with `http:` also everything you send. Choose "Don't connect" if you didn't expect the request. You can change the server in Settings → Developer options → Web proxy.
