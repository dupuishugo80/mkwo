FROM alpine:3.24 AS build
RUN apk add --no-cache build-base git
ARG PITSTOP_COMMIT=e8981af
RUN git clone --filter=blob:none --no-checkout https://github.com/exploitizm/mkw-pit-stop.git /src \
 && cd /src && git checkout "$PITSTOP_COMMIT" -- server/lobby runtime/net runtime/third_party/monocypher
WORKDIR /src
RUN cc -O2 -static -I runtime/net -I runtime/third_party/monocypher server/lobby/mkw_lobby.c runtime/net/net_proto.c \
    runtime/net/net_lobby.c runtime/net/net_udp.c runtime/third_party/monocypher/monocypher.c -o /mkw-lobby

FROM alpine:3.24
COPY --from=build /mkw-lobby /usr/local/bin/mkw-lobby
USER nobody
EXPOSE 11461/udp
ENTRYPOINT ["mkw-lobby"]
CMD ["--port", "11461"]
