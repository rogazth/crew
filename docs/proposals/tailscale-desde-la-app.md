# Tailscale desde la app: instalarlo e iniciar sesión

Decidido el 28 de diciembre de 2026.

**Mac: el paquete Standalone firmado**, `https://pkgs.tailscale.com/stable/Tailscale-latest-macos.pkg`. Es la variante que Tailscale recomienda siempre; la de la App Store va aislada, pide cuenta de Apple y no puede convivir con ella. Pide macOS 13.

1. «Install Tailscale»: crewd lo baja por HTTPS a una carpeta privada, y la página dice cuánto lleva. Se puede cancelar, y no queda nada.
2. `pkgutil --check-signature` tiene que decir que lo firma un certificado de Apple y que es `Developer ID Installer: … (W5364U7YZB)`, el Team ID de Tailscale. Si no, se borra y no se abre.
3. Se abre el instalador de macOS. La persona confirma y pone ahí su contraseña; Crew no la ve.
4. El propio paquete abre Tailscale al terminar. macOS pide aprobar la extensión de red y la configuración de VPN.
5. En cuanto Tailscale contesta sin sesión, se abre su inicio de sesión en el navegador, una sola vez y solo en la ventana donde se pulsó, y la página sigue sola. Es la misma pulsación: «Sign in to Tailscale» se pulsa aparte solo si se volvió sin terminar o si ya estaba instalado.

**No se puede automatizar en Mac:** la confirmación y la contraseña del instalador, aprobar la extensión de red (Ajustes del Sistema > General > Ítems de inicio y extensiones; antes de macOS 15, Privacidad y seguridad), permitir la VPN, y entrar en la cuenta.

**Linux: el instalador oficial**, `https://tailscale.com/install.sh`, como administrador: `sudo -n` si no pide contraseña, `pkexec` si hay escritorio y, si no, la orden para copiar. Lo único que no se automatiza es la contraseña del sistema y entrar en la cuenta.

Documentación: [variantes de macOS](https://tailscale.com/docs/concepts/macos-variants), [instalar en Mac](https://tailscale.com/docs/install/mac), [aprobar la extensión](https://tailscale.com/docs/concepts/macos-sysext), [instalar en Linux](https://tailscale.com/docs/install/linux), [`pkgutil` y no `spctl`](https://developer.apple.com/forums/thread/817887).

## Por qué es aceptable ejecutar `install.sh`

Es lo que Tailscale publica para instalar en Linux, y lo que hace es añadir su repositorio firmado e instalar con el gestor de paquetes de la distribución: los paquetes los comprueba ese gestor. Aun así no se ejecuta a ciegas:

- Se baja entero, solo por HTTPS, y ninguna redirección sale de `tailscale.com`.
- Se comprueba antes de ejecutar: tamaño, `#!/bin/sh`, el copyright de Tailscale y que acaba en su `main`, que es la línea que lo pone en marcha. Una descarga cortada o la página de un portal cautivo no pasan. No hay firma ni suma publicada del script: la confianza es la de HTTPS con su dominio, la misma que la de su orden oficial.
- No pasa por el disco. Lo que se comprobó se le da a `/bin/sh` desde la memoria, así que nadie puede cambiarlo entre medias por otro archivo que correría como administrador.
- Solo tras pulsar «Install Tailscale», y sin Crew de por medio en la contraseña: la pide el sistema.

Una vez que corre como administrador ya no se puede cancelar: dejaría el gestor de paquetes a medias.

## Lo que hay en crewd

`tailscale_status`, `tailscale_install`, `tailscale_connect`, `tailscale_allow` y `tailscale_cancel`, y el evento `tailscale`. No encienden el acceso del teléfono, que usa por debajo las mismas órdenes. Un crewd que no los conoce deja la página como estaba: abre la de descarga de Tailscale.

El permiso para que Crew cambie Tailscale en Linux (`tailscale set --operator`) va en la misma petición de contraseña que la instalación, y se dice antes de ponerla: «Enter your password to install and manage it». La orden para copiar lleva las dos a la vista. Si ese permiso falla, lo instalado se queda, y se pide aparte al iniciar sesión, como a quien ya tenía Tailscale.

## HTTPS, para el celular

La página del celular se sirve por HTTPS, que cada tailnet activa una vez en la web de Tailscale. No hay orden que lo haga.

- `tailscale serve` da el enlace de esa página. La app lo abre sola, una vez por cada «Show code» pulsado en este computador, y crewd sigue preguntando hasta que está activo.
- Solo lo puede activar un administrador. `tailscale status --json` dice en `Self.CapMap` si la cuenta de este computador es `is-owner` o `is-admin`; si no lo es, no se abre nada y se ofrece el enlace para mandárselo. Sin ese dato se supone que puede.
- El primer certificado tarda. Antes de dar la dirección por lista, crewd la abre él mismo, contra la IP de este nodo y comprobando el certificado, durante 3 minutos como mucho; pasado ese tiempo lo dice y ofrece «Try again». Donde un computador no puede llegar a su propia IP de Tailscale (redes en modo usuario) no se comprueba y el código sale igual.
