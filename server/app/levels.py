LEVELS = [
    (0, "Новичок"),
    (50, "Любитель"),
    (150, "Завсегдатай"),
    (300, "Знаток"),
    (500, "Стратег"),
    (800, "Мастер настолок"),
    (1200, "Гроссмейстер"),
]

XP_REWARDS = {
    "onboarding": 10,
    "createGame": 40,
    "joinGame": 15,
    "createGroup": 25,
    "joinGroup": 5,
}

# Создать пустую игру или группу ничего не стоит, поэтому за создание платим
# ограниченное число раз в сутки — иначе опыт фармится за минуту
XP_DAILY_LIMITS = {
    "createGame": 3,
    "createGroup": 3,
}

# Уровень персонала не зависит от опыта. У админа он бесконечный —
# в JSON это null, клиент рисует «∞»
STAFF_LEVELS = {
    "moderator": (999, "Модератор"),
    "admin": (None, "Администратор"),
}


def is_staff(role: str) -> bool:
    return role in ("moderator", "admin")


def level_info(xp: int, role: str = "user") -> dict:
    if role in STAFF_LEVELS:
        level, title = STAFF_LEVELS[role]
        return {"level": level, "title": title, "xp": xp, "levelStartXp": 0, "nextLevelXp": None}

    idx = 0
    while idx + 1 < len(LEVELS) and xp >= LEVELS[idx + 1][0]:
        idx += 1

    next_xp = LEVELS[idx + 1][0] if idx + 1 < len(LEVELS) else None
    return {
        "level": idx + 1,
        "title": LEVELS[idx][1],
        "xp": xp,
        "levelStartXp": LEVELS[idx][0],
        "nextLevelXp": next_xp,
    }
