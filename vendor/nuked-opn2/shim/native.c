/* Host build of the same entry points, for scripts/test-opn2.mjs: "w port reg val" / "r frames" / "q port reg val" / "s frames" on stdin. */
#include <stdio.h>
#include "../ym3438.h"
void opn2_reset(void);
void opn2_write(int port, int reg, int val);
Bit16s *opn2_buffer(void);
void opn2_render(int frames);
int opn2_queue(int port, int reg, int val);
void opn2_stream(int frames);

int main(void) {
    char op;
    int a, b, c;
    opn2_reset();
    while (scanf(" %c", &op) == 1) {
        if (op == 'w' && scanf("%d %d %d", &a, &b, &c) == 3) opn2_write(a, b, c);
        else if (op == 'r' && scanf("%d", &a) == 1) {
            opn2_render(a);
            for (int i = 0; i < a; i++) printf("%d\n", opn2_buffer()[i]);
        } else if (op == 'q' && scanf("%d %d %d", &a, &b, &c) == 3) {
            if (!opn2_queue(a, b, c)) return 3;
        } else if (op == 's' && scanf("%d", &a) == 1) {
            opn2_stream(a);
            for (int i = 0; i < a; i++) printf("%d\n", opn2_buffer()[i]);
        } else return 2;
    }
    return 0;
}
