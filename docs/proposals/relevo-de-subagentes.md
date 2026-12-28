# Relevo de subagentes por presupuesto de contexto

> Estado: **idea, sin empezar** · 27 dic 2026

## Problema

Un subagente con un trabajo largo tiene hoy dos salidas malas: seguir con un contexto enorme, que cada llamada vuelve a leer (hasta 729k tokens en un trabajo real), o compactar muchas veces. Con 13 a 17 compactaciones ya hubo tareas mal terminadas porque se perdió el objetivo. El aviso al padre cada tres compactaciones (`mailbox::COMPACTIONS_TOLD`) lo hace visible, pero no lo evita.

Dejar que el modelo elija la ventana de contexto no basta: solo mueve el punto en que compacta.

## Idea

Una opción en `delegate`, por ejemplo `context_budget`, que pone el modelo que delega, con un valor por defecto (200k para empezar). Al llegar al presupuesto, el subagente **entrega un relevo en vez de compactar**:

1. Crew le pide que cierre el paso en curso y entregue qué hizo, qué falta y qué decisiones tomó.
2. El padre recibe el relevo y decide: lanzar uno nuevo con el objetivo original y el relevo, ampliar el presupuesto o darlo por terminado.
3. La compactación del proveedor queda como red de seguridad.

El objetivo lo guarda el padre, así que no se degrada de resumen en resumen. Si el presupuesto se queda corto, el costo es un relevo de más, no una tarea mal hecha.

## Por resolver

- La calidad del relevo: si es pobre, el siguiente vuelve a leer el código.
- Cómo pedirlo a mitad de un turno en cada proveedor.
- El valor por defecto, con datos de uso real.

## Antes de construirlo

Probarlo a mano: pedir el relevo en el prompt de `delegate` en trabajos reales, y mirar si el siguiente subagente sigue bien y cuánto gasta.
