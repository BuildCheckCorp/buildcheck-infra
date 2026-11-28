# Диаграмма классов BuildCheck

Диаграмма построена по фактическому коду репозитория `buildcheck-backend`. Показаны только
ключевые классы и только их открытые методы — с параметрами и типом результата, как в коде.
У ORM-моделей приведены ключевые поля.

Отрисованные версии: [class-diagram.svg](class-diagram.svg), [class-diagram.png](class-diagram.png).

Компактная версия для Word (альбомный лист A4): исходник PlantUML
[class-diagram-word.puml](class-diagram-word.puml), картинка [class-diagram-word.png](class-diagram-word.png).
Те же 19 классов и связи, но у методов только имена параметров, а у крупных классов
показаны основные методы и поля. Перерисовать:

```bash
cd buildcheck-infra/docs
docker run --rm -u root -e PLANTUML_LIMIT_SIZE=16384 -v "$PWD":/data -w /data \
  plantuml/plantuml -charset UTF-8 -tpng class-diagram-word.puml
```

```mermaid
classDiagram
    direction TB

    %% ===== Движок совместимости (app/compat) =====
    class CompatEngine {
        +check(parts: list~Part~) CompatReport
        +is_compatible_with(parts: list~Part~, candidate: Part) bool
        +effective_params(rule: BaseRule) dict
        +is_enabled(rule: BaseRule) bool
    }
    class BaseRule {
        <<abstract>>
        +code: str
        +description: str
        +default_severity: Severity
        +default_params: dict
        +check(ctx: BuildContext, params: dict) list~Finding~*
    }
    class CpuMotherboardSocketRule {
        +check(ctx: BuildContext, params: dict) list~Finding~
    }
    class PsuWattageRule {
        +check(ctx: BuildContext, params: dict) list~Finding~
    }

    %% ===== Парсеры магазинов (parsers) =====
    class BaseParser {
        <<abstract>>
        +store: str
        +start_urls() list~str~*
        +parse(html: str, url: str) list~RawOffer~*
        +fetch(url: str) str
        +normalize(raw: RawOffer) NormalizedOffer
        +save(offer: NormalizedOffer) Offer
        +run(run: ParserRun | None, trigger: str) ParserRun
        +next_page_url(html: str, url: str) str | None
        +looks_blocked(status: int, html: str) bool
        +looks_rate_limited(status: int, html: str, final_url: str) bool
        +empty_page_is_error(url: str) bool
        +stale_components() list~Component~
    }
    class DnsParser {
        +start_urls() list~str~
        +category_urls() list~str~
        +parse(html: str, url: str) list~RawOffer~
        +normalize(raw: RawOffer) NormalizedOffer
        +next_page_url(html: str, url: str) str | None
    }
    class CitilinkParser {
        +start_urls() list~str~
        +category_urls() list~str~
        +parse(html: str, url: str) list~RawOffer~
        +next_page_url(html: str, url: str) str | None
    }
    class RegardParser {
        +start_urls() list~str~
        +parse(html: str, url: str) list~RawOffer~
        +normalize(raw: RawOffer) NormalizedOffer
        +empty_page_is_error(url: str) bool
    }
    class FeedImporter {
        +start_urls() list~str~
        +parse(html: str, url: str) list~RawOffer~
        +normalize(raw: RawOffer) NormalizedOffer
        +import_file(content: bytes, filename: str) ParserRun
    }
    class Normalizer {
        +find_component(mpn: str | None, brand: str | None, model: str | None, title: str) tuple~int, str~ | None
        +normalize(raw: RawOffer) NormalizedOffer
        +components_count() int
    }
    class ParserScheduler {
        +enqueue_all(trigger: str) list~int~
        +process_queue() int
        +execute(db: Session, run: ParserRun) ParserRun
        +recover_interrupted() int
        +close_stale_runs(max_age: timedelta) int
        +start() None
    }

    %% ===== Сервисы (app/services) =====
    class BuildService {
        +resolve_items(items: list~ItemIn~) list[tuple[Component, int]]
        +evaluate(items: list[tuple[Component, int]]) EvaluationOut
        +list_for_user(user: User) list~BuildSummary~
        +get_owned(user: User, build_id: int) Build
        +get_shared(share_token: str) SharedBuildOut
        +to_out(build: Build) BuildOut
        +create(user: User, name: str, items: list~ItemIn~) Build
        +update(user: User, build_id: int, name: str | None, items: list~ItemIn~ | None) Build
        +delete(user: User, build_id: int) None
        +set_item(user: User, build_id: int, component_id: int, qty: int) Build
        +remove_item(user: User, build_id: int, component_id: int) Build
        +replace_item(user: User, build_id: int, component_id: int, new_component_id: int) Build
        +enable_share(user: User, build_id: int, regenerate: bool) ShareOut
        +disable_share(user: User, build_id: int) None
    }
    class PriceService {
        +calculate(items: list[tuple[Component, int]]) PricingOut
        +best_offer(component: Component) Offer | None
        +visible_offers(component: Component) list~Offer~
    }
    class RecommendationService {
        +recommend(request: RecommendationIn, build: list[tuple[Component, int]]) RecommendationOut
    }
    class UserService {
        +register(email: str, password: str, consent: bool, role: str) User
        +authenticate(email: str, password: str) User
        +issue_tokens(user: User) TokenPair
        +refresh(refresh_token: str) tuple~User, TokenPair~
        +logout(refresh_token: str) None
        +delete_account(user: User, password: str) None
        +ensure_admin(email: str, password: str) User
        +get(user_id: int) User | None
        +get_by_email(email: str) User | None
    }

    %% ===== ORM-модели (app/models) =====
    class User {
        +id: int
        +email: str
        +password_hash: str
        +role: str
        +created_at: datetime
    }
    class Component {
        +id: int
        +category: str
        +brand: str
        +model: str
        +mpn: str
        +specs: dict
        +is_demo: bool
    }
    class Offer {
        +component_id: int
        +store: str
        +price: Decimal
        +in_stock: bool
        +url: str
        +is_demo: bool
        +updated_at: datetime
    }
    class Build {
        +id: int
        +user_id: int
        +name: str
        +share_token: str | None
        +updated_at: datetime
    }

    %% ----- наследование -----
    BaseRule <|-- CpuMotherboardSocketRule : правило
    BaseRule <|-- PsuWattageRule : правило
    BaseParser <|-- DnsParser : магазин DNS
    BaseParser <|-- CitilinkParser : магазин Ситилинк
    BaseParser <|-- RegardParser : магазин Регард
    BaseParser <|-- FeedImporter : импорт файла цен

    %% ----- зависимости и ассоциации -----
    CompatEngine o-- "25" BaseRule : применяет правила
    BuildService ..> CompatEngine : проверяет совместимость
    BuildService ..> PriceService : считает стоимость
    RecommendationService ..> CompatEngine : отбирает совместимые
    RecommendationService ..> PriceService : сортирует по цене
    ParserScheduler ..> BaseParser : запускает по расписанию и из очереди
    BaseParser ..> Normalizer : сопоставляет товар с каталогом
    BaseParser ..> Offer : сохраняет цены
    Normalizer ..> Component : ищет по MPN, затем по бренду и модели
    PriceService ..> Offer : читает цены (без демо)
    BuildService ..> Build : создаёт и изменяет
    UserService ..> User : создаёт и проверяет
    User "1" *-- "0..*" Build : владеет сборками
    Build "0..*" o-- "0..*" Component : содержит (build_items, qty)
    Component "1" *-- "0..3" Offer : предложения магазинов
```

## Пояснения

| Группа | Классы | Файлы |
|---|---|---|
| Движок совместимости | `CompatEngine`, `BaseRule` и два примера правил из 25: `CpuMotherboardSocketRule` (сокет процессора и платы), `PsuWattageRule` (мощность блока питания) | `app/compat/engine.py`, `app/compat/base.py`, `app/compat/rules/platform.py`, `app/compat/rules/power.py` |
| Парсеры | `BaseParser` (конвейер fetch → parse → normalize → save), `DnsParser`, `CitilinkParser`, `RegardParser` (поиск по каталогу regard.ru обычным HTTP, данные из `__NEXT_DATA__`), `FeedImporter` (импорт цен из CSV/YML через админку), `Normalizer` (в том числе отсев уценённых и б/у товаров для всех магазинов), `ParserScheduler` | `parsers/base.py`, `parsers/dns/parser.py`, `parsers/citilink/parser.py`, `parsers/regard/parser.py`, `parsers/feed.py`, `parsers/normalizer.py`, `parsers/scheduler.py` |
| Сервисы | `BuildService` (сборки), `PriceService` (цены), `RecommendationService` (рекомендации), `UserService` (пользователи) | `app/services/builds.py`, `prices.py`, `recommendations.py`, `users.py` |
| ORM-модели | `User`, `Component`, `Offer` (`is_demo` — демо-цена, пользователю не показывается), `Build` | `app/models/user.py`, `catalog.py`, `build.py` |

Условные обозначения:

- `<|--` — наследование: все правила наследуют `BaseRule`, все парсеры — `BaseParser`;
- `..>` — зависимость (класс использует другой класс);
- `*--` и `o--` — композиция и агрегация между моделями;
- методы, помеченные `*`, абстрактные: их реализует каждый наследник;
- запись `list~Part~` в исходнике диаграммы — это `list[Part]` в коде (так в Mermaid
  записываются обобщённые типы; на картинке они показаны в угловых скобках).

Замечания:

- Сервисы получают движок через `CompatService.engine()` — тонкую обёртку, которая читает
  настройки правил из таблицы `compat_rules`; на диаграмме она опущена, показана сама
  зависимость от `CompatEngine`.
- Связь `Build` — `Component` хранится в таблице `build_items` (модель `BuildItem` с полем
  `qty`).
- Параметры со значениями по умолчанию показаны без значений: `run(run=None, trigger="manual")`,
  `enqueue_all(trigger="schedule")`, `find_component(..., title="")`,
  `register(..., role="user")`, `enable_share(..., regenerate=False)`,
  `close_stale_runs(max_age=STALE_AFTER)`, `import_file(..., filename="")`.
- В задании диаграмма ограничена 10–15 классами, но перечисленный там же обязательный
  состав (движок, базовое правило с примерами, четыре класса парсеров, нормализатор,
  планировщик, четыре сервиса, четыре модели) даёт 18 классов при двух примерах правил.
  Оставлен полный обязательный состав с минимальным числом примеров; позже добавлен
  `FeedImporter` (импорт цен) — 19 классов. Третий магазин Ozon заменён на Регард
  (`RegardParser`), модель доверенных продавцов Ozon удалена вместе с ним.
- `normalize` у `DnsParser` и `RegardParser` переопределён для товаров без цены: карточка
  «Нет в наличии» (или архивный товар Регарда) оставляет последнюю реальную цену детали
  с отметкой «нет в наличии». `looks_rate_limited` распознаёт «слишком много запросов»
  и в виде страницы с капчей (Ситилинк, `/waf/captcha`): такая страница ставит парсер
  на паузу и повторяется, как ответ HTTP 429.
- Импорт каталога из DNS (`parsers/dns/catalog_import.py`, класс `CatalogCollector`) не
  наследует `BaseParser` и на диаграмме не показан.

## Как перерисовать

```bash
cd buildcheck-infra/docs
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/data minlag/mermaid-cli \
  -i /data/class-diagram.md -o /data/class-diagram.svg -b white
docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/data minlag/mermaid-cli \
  -i /data/class-diagram.md -o /data/class-diagram.png -b white -s 2
# mermaid-cli names the files class-diagram-1.svg / class-diagram-1.png for Markdown input
mv class-diagram-1.svg class-diagram.svg && mv class-diagram-1.png class-diagram.png
```
