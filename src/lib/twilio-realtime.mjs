import { WebSocket } from "ws";

const maxQueuedAudioChunks = 250;
const voiceTools = [
  {
    type: "function",
    name: "get_menu",
    description: "Retrieve the restaurant's current available menu and prices.",
    parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
  },
  {
    type: "function",
    name: "create_order",
    description: "Save a caller-confirmed order after repeating its complete details.",
    parameters: {
      type: "object",
      properties: {
        customerName: { type: "string" },
        items: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              quantity: { type: "integer", minimum: 1, maximum: 20 },
              options: { type: "string" },
            },
            required: ["name", "quantity"],
            additionalProperties: false,
          },
        },
        mode: { type: "string", enum: ["pickup", "delivery"] },
        deliveryAddress: { type: "string" },
        requestedFor: { type: "string", description: "ISO 8601 date-time with timezone." },
        reminderConsent: {
          type: "boolean",
          description: "True only if the caller explicitly agrees to a reminder call.",
        },
        confirmedByCaller: {
          type: "boolean",
          description: "True only after the caller explicitly confirms the read-back.",
        },
      },
      required: ["customerName", "items", "mode", "confirmedByCaller"],
      additionalProperties: false,
    },
  },
  {
    type: "function",
    name: "create_reservation",
    description: "Save a reservation request for restaurant confirmation.",
    parameters: {
      type: "object",
      properties: {
        customerName: { type: "string" },
        partySize: { type: "integer", minimum: 1, maximum: 30 },
        reservedAt: { type: "string", description: "ISO 8601 date-time with timezone." },
        preferences: { type: "string" },
        confirmedByCaller: {
          type: "boolean",
          description: "True only after the caller explicitly confirms the read-back.",
        },
      },
      required: ["customerName", "partySize", "reservedAt", "confirmedByCaller"],
      additionalProperties: false,
    },
  },
];

function getVoiceActionUrl() {
  const baseUrl =
    process.env.APP_URL ||
    `http://127.0.0.1:${process.env.PORT || "3000"}`;
  return new URL("/api/voice/actions", baseUrl);
}

async function sendVoiceAction(action, context, args = {}) {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    throw new Error("AUTH_SECRET is not configured");
  }

  const response = await fetch(getVoiceActionUrl(), {
    method: "POST",
    headers: {
      authorization: `Bearer ${secret}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      action,
      restaurantId: context.restaurantId,
      callerPhone: context.callerPhone,
      callSid: context.callSid,
      arguments: args,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  if (!response.ok) {
    throw new Error(`Voice action endpoint returned HTTP ${response.status}`);
  }
  return response.json();
}

export function connectRealtimeVoice(twilioSocket) {
  const apiKey = process.env.OPENAI_API_KEY;
  const model = process.env.OPENAI_REALTIME_MODEL;
  const voice = process.env.OPENAI_REALTIME_VOICE || "verse";
  if (!apiKey || !model) {
    console.error("OpenAI Realtime is not configured");
    twilioSocket.close(1011, "Voice service is not configured");
    return;
  }

  const realtimeUrl = new URL("wss://api.openai.com/v1/realtime");
  realtimeUrl.searchParams.set("model", model);
  const openAiSocket = new WebSocket(realtimeUrl, {
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "OpenAI-Beta": "realtime=v1",
    },
  });

  let streamSid;
  let callContext;
  let restaurantContext;
  let openAiConnected = false;
  let sessionReady = false;
  let queuedAudio = [];

  function configureSessionWhenReady() {
    if (!openAiConnected || !restaurantContext || !callContext) {
      return;
    }

    const restaurant = restaurantContext.restaurant;
    openAiSocket.send(
      JSON.stringify({
        type: "session.update",
        session: {
          modalities: ["text", "audio"],
          instructions:
            `Tu es ${restaurant.assistantName}, l'assistant vocal de ${restaurant.name}. ` +
            `Réponds en français, chaleureusement et brièvement. Adresse du restaurant : ` +
            `${restaurant.address || "non renseignée"}. Fuseau horaire : ${restaurant.timezone}. ` +
            `La monnaie utilisée est ${restaurant.currency}. Horaires : ` +
            `${JSON.stringify(restaurant.openingHours)}. ` +
            "Utilise get_menu avant de donner des prix ou confirmer la disponibilité. " +
            "Pour une commande ou une réservation, recueille tous les détails, répète-les, " +
            "puis appelle l'outil uniquement après un oui explicite. Une commande reste en attente " +
            "d'acceptation du restaurant; une réservation est une demande et n'est pas confirmée. " +
            "Pour un rappel téléphonique, demande un accord explicite avant de passer reminderConsent à true. " +
            "Ne prétends jamais qu'une opération est enregistrée si l'outil a échoué.",
          voice: restaurant.voice || voice,
          input_audio_format: "g711_ulaw",
          output_audio_format: "g711_ulaw",
          tools: voiceTools,
          tool_choice: "auto",
          turn_detection: {
            type: "server_vad",
            threshold: 0.5,
            prefix_padding_ms: 300,
            silence_duration_ms: 500,
            create_response: true,
            interrupt_response: true,
          },
        },
      }),
    );
  }

  async function handleToolCall(event) {
    let args;
    try {
      args = JSON.parse(event.arguments || "{}");
      const result = await sendVoiceAction(event.name, callContext, args);
      openAiSocket.send(
        JSON.stringify({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: event.call_id,
            output: JSON.stringify(result),
          },
        }),
      );
    } catch (error) {
      console.error("Voice tool execution failed:", error.message);
      openAiSocket.send(
        JSON.stringify({
          type: "conversation.item.create",
          item: {
            type: "function_call_output",
            call_id: event.call_id,
            output: JSON.stringify({
              ok: false,
              error: "The requested operation could not be completed. Apologize and ask the caller to contact the restaurant.",
            }),
          },
        }),
      );
    }

    openAiSocket.send(
      JSON.stringify({
        type: "response.create",
        response: { modalities: ["audio"] },
      }),
    );
  }

  const setupTimeout = setTimeout(() => {
    if (!sessionReady && twilioSocket.readyState === WebSocket.OPEN) {
      console.error("OpenAI Realtime session setup timed out");
      twilioSocket.close(1011, "Voice service timed out");
      openAiSocket.close();
    }
  }, 15_000);

  twilioSocket.on("message", (rawMessage) => {
    let message;
    try {
      message = JSON.parse(rawMessage.toString());
    } catch {
      console.error("Received an invalid Twilio media stream message");
      twilioSocket.close(1003, "Invalid media stream message");
      openAiSocket.close();
      return;
    }

    if (message.event === "start") {
      streamSid = message.start?.streamSid;
      const customParameters = message.start?.customParameters;
      if (
        !customParameters ||
        typeof customParameters.restaurantId !== "string" ||
        typeof customParameters.callSid !== "string"
      ) {
        console.error("Twilio stream is missing restaurant call context");
        twilioSocket.close(1008, "Call context is unavailable");
        openAiSocket.close();
        return;
      }

      callContext = {
        restaurantId: customParameters.restaurantId,
        callerPhone: customParameters.callerPhone,
        callSid: customParameters.callSid,
      };
      void sendVoiceAction("get_context", callContext)
        .then((context) => {
          restaurantContext = context;
          configureSessionWhenReady();
        })
        .catch((error) => {
          console.error("Could not load restaurant voice context:", error.message);
          twilioSocket.close(1011, "Restaurant is not configured");
          openAiSocket.close();
        });
      return;
    }

    if (message.event === "media" && typeof message.media?.payload === "string") {
      const audioEvent = {
        type: "input_audio_buffer.append",
        audio: message.media.payload,
      };

      if (sessionReady && openAiSocket.readyState === WebSocket.OPEN) {
        openAiSocket.send(JSON.stringify(audioEvent));
      } else {
        if (queuedAudio.length >= maxQueuedAudioChunks) {
          console.error("Twilio audio arrived before the realtime session was ready");
          twilioSocket.close(1011, "Voice service is not ready");
          openAiSocket.close();
          return;
        }
        queuedAudio.push(audioEvent);
      }
      return;
    }

    if (message.event === "stop") {
      if (callContext) {
        void sendVoiceAction("finish_call", callContext).catch((error) => {
          console.error("Could not finish call log:", error.message);
        });
      }
      openAiSocket.close();
    }
  });

  openAiSocket.on("open", () => {
    openAiConnected = true;
    configureSessionWhenReady();
  });

  openAiSocket.on("message", (rawMessage) => {
    let event;
    try {
      event = JSON.parse(rawMessage.toString());
    } catch {
      console.error("Received an invalid OpenAI Realtime event");
      twilioSocket.close(1011, "Voice service returned an invalid response");
      openAiSocket.close();
      return;
    }

    if (event.type === "error") {
      console.error("OpenAI Realtime reported an error:", event.error?.code || "unknown");
      twilioSocket.close(1011, "Voice service error");
      openAiSocket.close();
      return;
    }

    if (event.type === "session.updated") {
      sessionReady = true;
      clearTimeout(setupTimeout);

      for (const audioEvent of queuedAudio) {
        openAiSocket.send(JSON.stringify(audioEvent));
      }
      queuedAudio = [];

      openAiSocket.send(
        JSON.stringify({
          type: "response.create",
          response: { modalities: ["audio"] },
        }),
      );
      return;
    }

    if (event.type === "input_audio_buffer.speech_started" && streamSid) {
      if (twilioSocket.readyState === WebSocket.OPEN) {
        twilioSocket.send(JSON.stringify({ event: "clear", streamSid }));
      }
      return;
    }

    if (event.type === "response.function_call_arguments.done") {
      void handleToolCall(event);
      return;
    }

    if (
      event.type === "response.audio.delta" &&
      typeof event.delta === "string" &&
      streamSid &&
      twilioSocket.readyState === WebSocket.OPEN
    ) {
      twilioSocket.send(
        JSON.stringify({
          event: "media",
          streamSid,
          media: { payload: event.delta },
        }),
      );
    }
  });

  openAiSocket.on("error", (error) => {
    clearTimeout(setupTimeout);
    console.error("OpenAI Realtime connection failed:", error.message);
    if (twilioSocket.readyState === WebSocket.OPEN) {
      twilioSocket.close(1011, "Voice service connection failed");
    }
  });

  openAiSocket.on("close", () => {
    clearTimeout(setupTimeout);
    if (twilioSocket.readyState === WebSocket.OPEN) {
      twilioSocket.close(1011, "Voice service disconnected");
    }
  });

  twilioSocket.on("close", () => {
    clearTimeout(setupTimeout);
    if (openAiSocket.readyState === WebSocket.OPEN) {
      openAiSocket.close();
    }
  });

  twilioSocket.on("error", (error) => {
    clearTimeout(setupTimeout);
    console.error("Twilio media stream failed:", error.message);
    openAiSocket.close();
  });
}
