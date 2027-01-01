// The game's side door: one local wireless room over Pit Stop's session engine (runtime/net, MIT), with no game behind
// it. The master server drives it over stdin/stdout, each frame: u8 kind, u16 length (little-endian), body.
//   in   'I' NetworkInfo (0x480) + SecurityConfig (0x44): opens the room      'A' advertise data
//        'S' u16 source port, u32 destination ip, u16 destination port, datagram     'L' u8 locked      'K' u32 ip: puts that player out
//        'J' u32 ip, u16 port, UserConfig (0x30) + SecurityConfig (0x44): joins the first room found there (gate join)
//   out  'R' u16 UDP port, u32 virtual ip: the room is open      'N' NetworkInfo: the players changed
//        'D' u32 source ip, u16 source port, u32 destination ip, u16 destination port, datagram      'T' text
// gate scan <ip> <port> prints the NetworkInfo of the rooms there, in hex.
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#ifdef _WIN32
#include <winsock2.h>
#include <windows.h>
#include <bcrypt.h>
#include <fcntl.h>
#include <io.h>
#else
#include <pthread.h>
#include <sys/random.h>
#include <unistd.h>
#endif

#include "net_lobby.h"
#include "net_session.h"

static NetSession *g_s;

#ifdef _WIN32
static CRITICAL_SECTION g_mu;
static void lock(void) { EnterCriticalSection(&g_mu); }
static void unlock(void) { LeaveCriticalSection(&g_mu); }
static uint64_t now_ms(void) { return GetTickCount64(); }
static int rnd(void *p, size_t n) { return BCryptGenRandom(NULL, p, (ULONG)n, BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0; }
#else
static pthread_mutex_t g_mu = PTHREAD_MUTEX_INITIALIZER;
static void lock(void) { pthread_mutex_lock(&g_mu); }
static void unlock(void) { pthread_mutex_unlock(&g_mu); }
static uint64_t now_ms(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC, &t);
    return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000;
}
static int rnd(void *p, size_t n) { return getrandom(p, n, 0) == (ssize_t)n; }
#endif

static void put(int kind, const void *head, int nh, const void *body, int nb) {
    uint8_t h[3] = {(uint8_t)kind, (uint8_t)(nh + nb), (uint8_t)((nh + nb) >> 8)};
    fwrite(h, 1, 3, stdout), fwrite(head, 1, (size_t)nh, stdout), fwrite(body, 1, (size_t)nb, stdout), fflush(stdout);
}

static int g_text;
static void logf_(const char *fmt, ...) {
    char b[400];
    va_list ap;
    va_start(ap, fmt);
    int n = vsnprintf(b, sizeof b, fmt, ap);
    va_end(ap);
    if (n > (int)sizeof b - 1) n = sizeof b - 1;
    if (g_text) fprintf(stderr, "%s\n", b); else put('T', "", 0, b, n);
}

static void on_data(void *ctx, uint32_t si, uint16_t sp, uint32_t di, uint16_t dp, const uint8_t *p, int n) {
    (void)ctx;
    uint8_t h[12];
    st32(h, si), st16(h + 4, sp), st32(h + 6, di), st16(h + 10, dp);
    put('D', h, 12, p, n);
}
static NetAddr g_to;
static uint8_t g_user[LDN_USER_CONFIG + LDN_SECURITY_CONFIG];
static int g_in;
static void on_change(void *ctx) {
    (void)ctx;
    if (g_s && g_to.ip) {
        if (net_session_state(g_s) == NET_GONE) exit(0);
        if (!g_in) {
            uint8_t h[6];
            g_in = 1, st16(h, net_session_port(g_s)), st32(h + 2, net_session_vip(g_s));
            put('N', "", 0, net_session_info(g_s), LDN_NETWORK_INFO), put('R', "", 0, h, 6);
            return;
        }
    }
    if (g_s && !g_text) put('N', "", 0, net_session_info(g_s), LDN_NETWORK_INFO);
}

static void command(int kind, const uint8_t *b, int n) {
    if (kind == 'I' && n == LDN_NETWORK_INFO + LDN_SECURITY_CONFIG) {
        if (!net_session_host(g_s, b)) { logf_("the room is already open"); return; }
        net_session_security(g_s, b + LDN_NETWORK_INFO);
        uint8_t h[6];
        st16(h, net_session_port(g_s)), st32(h + 2, net_session_vip(g_s));
        put('R', "", 0, h, 6);
    } else if (kind == 'A' && n <= LDN_ADVERTISE_MAX) {
        uint8_t *ni = net_session_info(g_s);
        memset(ni + NI_ADV, 0, LDN_ADVERTISE_MAX), memcpy(ni + NI_ADV, b, (size_t)n), st16(ni + NI_ADV_SIZE, (uint16_t)n);
        net_session_info_changed(g_s);
    } else if (kind == 'S' && n >= 8)
        net_session_send(g_s, ld16(b), ld32(b + 2), ld16(b + 6), b + 8, n - 8);
    else if (kind == 'J' && n == 6 + (int)sizeof g_user)
        g_to = (NetAddr){ld32(b), ld16(b + 4)}, memcpy(g_user, b + 6, sizeof g_user);
    else if (kind == 'L' && n == 1)
        net_session_lock(g_s, b[0]);
    else if (kind == 'K' && n == 4)
        net_session_kick(g_s, ld32(b));
}

// Looks for a room at g_to, then joins it
static void seek(void) {
    static uint64_t next;
    const NetFound *f;
    if (!g_to.ip || g_in || net_session_state(g_s) == NET_JOINING || now_ms() < next) return;
    next = now_ms() + 500;
    if (net_session_found(g_s, &f) > 0)
        net_session_join(g_s, f->addr, 0, f->info + NI_SESSION_ID, g_user, ld16(ni_node_c(f->info, 0) + NODE_LCV), g_user + LDN_USER_CONFIG);
    else net_session_scan(g_s, &g_to, 1);
}

static void reader(void) {
    static uint8_t b[65536];
    uint8_t h[3];
    while (fread(h, 1, 3, stdin) == 3) {
        int n = h[1] | h[2] << 8;
        if (fread(b, 1, (size_t)n, stdin) != (size_t)n) break;
        lock(), command(h[0], b, n), unlock();
    }
    lock(), net_session_free(g_s), exit(0);
}
#ifdef _WIN32
static DWORD WINAPI reader_main(void *a) { (void)a, reader(); return 0; }
#else
static void *reader_main(void *a) { (void)a, reader(); return NULL; }
#endif

int main(int argc, char **argv) {
    const char *sha = getenv("MKW_MAIN_SHA256"), *runtime = getenv("MKW_RUNTIME"), *version = getenv("MKW_GAME_VERSION");
    if (argc < 3 || !sha || !runtime || !version) {
        fputs("usage: gate host <port> | gate join 0 | gate scan <ip> <port>, with MKW_MAIN_SHA256, MKW_RUNTIME and MKW_GAME_VERSION\n", stderr);
        return 2;
    }
    int scan = !strcmp(argv[1], "scan");
    g_text = scan;
#ifdef _WIN32
    InitializeCriticalSection(&g_mu);
    _setmode(0, _O_BINARY), _setmode(1, _O_BINARY);
#endif
    NetConfig c = {.port = (uint16_t)(scan ? 0 : atoi(argv[2])), .random = rnd, .now_ms = now_ms, .log = logf_,
                   .on_data = on_data, .on_change = on_change};
    net_compat_tag(sha, atoi(version), runtime, c.compat);
    if (!(g_s = net_session_new(&c))) { fprintf(stderr, "no UDP socket: %s\n", net_udp_error()); return 1; }
    if (scan) {
        NetAddr to = {net_ip_parse(argv[2]), (uint16_t)atoi(argv[3])};
        net_session_scan(g_s, &to, 1);
        for (uint64_t end = now_ms() + 600; now_ms() < end;) net_udp_wait(net_session_fd(g_s), 10), net_session_poll(g_s);
        const NetFound *f;
        int n = net_session_found(g_s, &f);
        for (int i = 0; i < n; i++, puts("")) for (int k = 0; k < LDN_NETWORK_INFO; k++) printf("%02x", f[i].info[k]);
        return n ? 0 : 1;
    }
#ifdef _WIN32
    CreateThread(NULL, 0, reader_main, NULL, 0, NULL);
#else
    pthread_t t;
    pthread_create(&t, NULL, reader_main, NULL);
#endif
    for (;;) {
        net_udp_wait(net_session_fd(g_s), 5);
        lock(), net_session_poll(g_s), seek(), unlock();
    }
}
