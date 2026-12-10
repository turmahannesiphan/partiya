from app.db import clean_url, like_pattern
from app.levels import level_info
from app.limits import RateLimit, client_ip
from app.services.geocode import normalize
from app.services.groups import search_key


def test_like_pattern_escapes_wildcards():
    assert like_pattern("catan") == "%catan%"
    assert like_pattern("zq_") == "%zq\\_%"
    assert like_pattern("100%") == "%100\\%%"


def test_search_key():
    assert search_key("Ёлка НАСТОЛОК") == "елка настолок"


def test_normalize_address():
    assert normalize("пр. Абылай хана, д. 125") == "проспект Абылай хана, 125"
    assert normalize("ул. Панфилова 98") == "улица Панфилова 98"
    assert normalize("мкр-н Самал-2, 58") == "микрорайон Самал-2, 58"
    # «пр» внутри слова не трогаем
    assert normalize("Прага кафе") == "Прага кафе"


def test_levels():
    assert level_info(0)["level"] == 1
    assert level_info(49)["level"] == 1
    assert level_info(50)["level"] == 2
    assert level_info(5000)["nextLevelXp"] is None
    assert level_info(0, "admin")["level"] is None
    assert level_info(0, "moderator")["level"] == 999


def test_rate_limit_counts_each_key_separately():
    limit = RateLimit(2, 60, "стоп")
    limit.limit = 2  # в тестах лимиты по умолчанию подняты до 1000
    assert [limit.hit("1.1.1.1") for _ in range(3)] == [True, True, False]
    assert limit.hit("2.2.2.2") is True


def test_forwarded_for_not_trusted_by_default():
    # без прокси подделанный X-Forwarded-For не меняет IP, по которому считаем лимиты
    assert client_ip("6.6.6.6", "10.0.0.1") == "10.0.0.1"


def test_clean_url_drops_unknown_params():
    url = "postgresql://u:p@host/db?schema=public&sslmode=require&channel_binding=require"
    assert clean_url(url) == "postgresql://u:p@host/db?sslmode=require"
