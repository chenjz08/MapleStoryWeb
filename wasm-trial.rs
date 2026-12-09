const WIDTH: i32 = 800;
const PLAYER_WIDTH: i32 = 22;
const PLAYER_HEIGHT: i32 = 28;
const SOLIDS: [[i32; 4]; 4] = [
    [0, 350, WIDTH, 70],
    [248, 320, 58, 30],
    [412, 294, 96, 16],
    [594, 304, 80, 46],
];

#[derive(Clone, Copy)]
struct Player {
    x: i32,
    y: i32,
    velocity_y: i32,
    grounded: bool,
}

// The browser calls one instance synchronously on a single thread.
static mut PLAYER: Player = Player {
    x: 76,
    y: SOLIDS[0][1] - PLAYER_HEIGHT,
    velocity_y: 0,
    grounded: true,
};

#[no_mangle]
pub extern "C" fn step(direction: i32, jump: i32) {
    let mut player = unsafe { PLAYER };
    let dx = direction.clamp(-1, 1) * 4;
    player.x = (player.x + dx).clamp(0, WIDTH - PLAYER_WIDTH);
    for [x, y, width, height] in SOLIDS {
        if overlaps(player, x, y, width, height) {
            player.x = if dx > 0 { x - PLAYER_WIDTH } else { x + width };
        }
    }

    if jump != 0 && player.grounded {
        player.velocity_y = -12;
    }
    player.velocity_y = (player.velocity_y + 1).min(12);
    player.y += player.velocity_y;
    player.grounded = false;
    for [x, y, width, height] in SOLIDS {
        if overlaps(player, x, y, width, height) {
            player.grounded = player.velocity_y > 0;
            player.y = if player.grounded {
                y - PLAYER_HEIGHT
            } else {
                y + height
            };
            player.velocity_y = 0;
        }
    }
    unsafe { PLAYER = player };
}

fn overlaps(player: Player, x: i32, y: i32, width: i32, height: i32) -> bool {
    player.x < x + width
        && player.x + PLAYER_WIDTH > x
        && player.y < y + height
        && player.y + PLAYER_HEIGHT > y
}

#[no_mangle]
pub extern "C" fn solid_count() -> usize {
    SOLIDS.len()
}

#[no_mangle]
pub extern "C" fn solid(index: usize, component: usize) -> i32 {
    SOLIDS
        .get(index)
        .and_then(|solid| solid.get(component))
        .copied()
        .unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn player_x() -> i32 {
    unsafe { PLAYER.x }
}

#[no_mangle]
pub extern "C" fn player_y() -> i32 {
    unsafe { PLAYER.y }
}

#[no_mangle]
pub extern "C" fn player_width() -> i32 {
    PLAYER_WIDTH
}

#[no_mangle]
pub extern "C" fn player_height() -> i32 {
    PLAYER_HEIGHT
}
