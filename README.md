# Content-Mediasoup-bandwidth

Proyecto mínimo con Mediasoup para evaluación de ancho de banda con eco (echo). Replica la funcionalidad de [Content-PeerConnection-bandwidth](https://github.com/piranna/Content-PeerConnection-bandwidth) pero usando Mediasoup en lugar de WebRTC directo.

## Características

- **Servidor HTTP nativo**: Usa el módulo `http` de Node.js sin frameworks externos
- **Señalización minimalista**: Comunicación JSON sobre HTTP POST
- **Echo mediante Mediasoup**: El stream de video se envía al servidor Mediasoup y vuelve como eco
- **Control de bandwidth**: Permite ajustar el ancho de banda en tiempo real
- **Gráficas en tiempo real**: Visualización de bitrate y paquetes enviados
- **Video sintético**: Opción para usar video generado en canvas en lugar de cámara

## Requisitos

- Node.js v18 o superior
- npm

## Instalación

```bash
npm install
```

## Ejecución

```bash
npm start
```

Luego abre tu navegador en `http://localhost:3000`

## Uso

1. Click en **Call** para iniciar la sesión
2. Selecciona el ancho de banda deseado en el selector (75-2000 kbps o unlimited)
3. Opcional: Marca "Use synthetic video" antes de llamar para usar video sintético
4. Observa las gráficas de bitrate y paquetes en tiempo real
5. Click en **Hang Up** para finalizar

## Estructura del proyecto

```text
.
├── server.js           # Servidor HTTP con Mediasoup Worker/Router
├── public/
│   ├── index.html      # Interfaz de usuario
│   ├── main.css        # Estilos
│   ├── main.js         # Cliente con mediasoup-client
│   └── graph.js        # Librería de gráficas (de WebRTC samples)
├── package.json
└── README.md
```

## Tecnologías utilizadas

- **mediasoup** (^3.14.18): SFU para servidor
- **mediasoup-client** (^3.7.10): Cliente WebRTC
- Node.js `http` module para el servidor
- Canvas API para video sintético
- WebRTC Stats API para métricas

## Licencia

MIT
