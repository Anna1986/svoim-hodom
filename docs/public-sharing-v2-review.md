# Этап B: промежуточный результат для ревью — НЕ ГОТОВ К ПУБЛИКАЦИИ

Ветка `feature/public-sharing-v2` от защищённого main `314ec2a`. PR №26/редизайн не включены. В production ничего не применено: share остаётся точным P0 deny-handler, secrets/RLS/данные не менялись. Код v2 в отдельном `share-v2-qa`, не в deploy entrypoint share.

## Реализованные разрешённые части

- Новый объект PublicTripDTO v2: нейтральное название, валидные даты/время, стандартные категории/подписи, порядковые номера. Отдельные дни и блок без даты, спокойное отображение без времени. Проживание: заселение/выезд, без ежедневных дублей. Транспорт не разделяется на поезд/автобус без структурированных данных — честная фиксированная подпись «Поезд или автобус». Ни одного свободного заголовка, адреса, координаты, имени, ссылки, цены, реквизита или файла. Типы/значения/пределы массивов валидируются, неизвестные поля входящей публичной DTO отвергаются.
- Канонический JSON фиксированной схемы и SHA-256; WebCrypto HMAC-SHA-256 с доменным разделением preview/share/rate. Токен v2.kid.random256.signature, без пользовательских/record ID. SQL индексирует криптографический nonce; полного токена/подписи в таблице нет. Это уточнение первоначального предложения token_hash: случайный nonce — lookup key, HMAC проверяется по закрытой строке; одна лишь база nonce не даёт действительную ссылку.
- Kill switch и некорректный/отсутствующий keyring дают отказ ДО чтения тела/Auth/DB. Ключи только server env, ни одного production ключа создано/прочитано. Предел JSON body 4096 байт, не более 2000 входных записей/4000 этапов, max8 keys. Защитные заголовки всех ответов, фиксированные ошибки, без логирования токенов/payload.
- Durable rate budget: 300/min общая квота, 20/min на серверный HMAC от uid для owner operations; не доверяем spoofable forwarded IP. Защита ограничивает DB-нагрузку, но общий бюджет может быть исчерпан злоумышленником (отказ в доступе безопаснее утечки). Это не замена внешнему анти-DDoS/WAF; продакшен-квоты до включения требуют оценки нагрузки.
- Private.public_share_v2 + private.public_share_previews + private.public_share_rate. RLS включена; прямых grants anon/authenticated/service_role к таблицам нет. Доступ через два service_role-only public RPC. Приватные helper functions закрыты для этих ролей; SECURITY DEFINER, фиксированный пустой search_path. Нет ослабления существующей RLS/ролей.
- Приватные immutable triggers на НОВЫХ таблицах не позволяют очистить terminal/revoke/consume, продлить срок/сменить привязку или удалить tombstone. 168 часов ровно от server timestamp; preview 10 минут. Идемпотентность и общий advisory transaction lock при confirm/revoke; consumed preview не создаёт новый выпуск после отзыва.
- RPC выдаёт узкий source snapshot без raw JSON/free text/Auth/Storage. Авторизация владельца проверяется через Auth getUser на Edge и owner/record match в SQL. Draft проверяется также по authoritative planning_orders, не только флагу в JSON.
- ShareSheet: точный серверный предпросмотр → явное подтверждение → отдельная отправка/копирование, дата окончания, отмена без выпуска, предупреждение о раскрытии расписания и legacy links. «Всё» удалён. «Пригласить попутчика» отдельно вызывает существующий MembersSheet.
- Нейтральный navigator.share title/text. Перед preview/confirm используется существующий syncForHandoff: при ошибке/несинхронизированных offline edits отправка блокируется. DTO/receipt только в памяти, не IndexedDB/Cache Storage/localStorage. Офлайн публичная программа не кэшируется, частный офлайн-механизм не меняется.
- SharedTrip использует отдельный PublicProgram, без Trip/Item/Attachments/Linkify, строгий parse DTO до state. #/s/:token сохранён. Старый токен локально отображает точное нейтральное сообщение без API.
- invite_info/event_invite_info возвращают только type/scope/role (для legacy item_invites тоже); не трогают join_trip/join_event. Join/EventJoin не получают прежние имена/заголовки/ID и переходят к private данным только после успешного join. Клиент дополнительно заново строит neutral object, а не сохраняет raw RPC JSON.

## Блокирующее отдельное согласование

[Точный механизм необратимой инвалидации](public-sharing-irreversible-invalidation-proposal.md) требует триггеров на существующих public.records и public.planning_orders и закрытых ревизий. Они НЕ реализованы. Пока `private.public_share_ready()` неизменно false; env PUBLIC_SHARING_ENABLED=true сам по себе ничего не открывает. Замена ready требует отдельной согласованной миграции.

Нельзя считать этап B завершённым или тесты полной необратимости пройденными. Текущая проверка source hash в fetch инвалидирует НАБЛЮДАЕМОЕ изменение/trash; A→B→A БЕЗ fetch пока не ловит. Два соответствующих integration-сценария — TODO, не PASS. Перед завершением approved trigger-механизма optimistic source_hash также должен использовать единую SQL public projection, чтобы изменения структурированных, но фактически не отображаемых значений не давали лишней инвалидации. Сейчас hash narrow source строже digest DTO; в тестах неизменность приватных name/notes/ref/price/address подтверждена, но это не окончательное доказательство эквивалентности всех source→DTO преобразований.

Readiness отключает preview/list/confirm/fetch/revoke v2, поэтому это НЕ полноценный локальный Supabase релиз: UI проверяется mocked API; handler+real SQL — через явный QA-only readiness seam, который удаляется в finally. Никогда не применять такой seam к production.

## SQL для отдельного ревью и grants

1. `supabase/migrations/20261213101920_public_share_v2_closed.sql`: 3 private таблицы, immutable guards, source/date/time helpers, default-false readiness, service RPC.
2. `supabase/migrations/20261213102008_neutral_invitation_previews.sql`: только CREATE OR REPLACE двух preview RPC, существующие grants сохраняются; ни одного GRANT anon добавлено.

| Объект | anon/authenticated | service_role |
|---|---|---|
| 3 новые private таблицы | нет прямых прав, RLS on | нет прямых table grants |
| private helper/trigger/ready/source functions | EXECUTE отозван | EXECUTE отозван |
| public.public_share_v2_rpc(text,uuid,text,uuid,text,text,text,text) | EXECUTE отозван | EXECUTE |
| public.public_share_rate_v2(text,integer) | EXECUTE отозван | EXECUTE |
| invite_info / event_invite_info | прежние execute, только neutral response | прежние grants не расширены |

Никаких ALTER public.records/table policy/role изменений в deploy-миграциях. Исторический QA bootstrap и дополнение event PK находятся только tests/fixtures, не в migrations. Миграционные файлы сгенерированы `supabase migration new` CLI2.81.3, не применялись через production MCP. Supabase local advisors/full stack не запускались: использован контейнер PostgreSQL17 без сети/портов и явные catalog/grant assertions.

## Проверки и воспроизведение

- `npm test`: **55/55** (47 предыдущих, 8 новых core/HMAC/privacy/body-limit/kill-switch проверок). P0 tests остаются актуальными, share/index.ts не изменён.
- `npm run build`: TypeScript клиента + отдельная строгая проверка server shared modules + Vite успешны. Старое предупреждение о крупном чанке остаётся. Server configuration names, fixture keys и private sentinels отсутствуют в client JS.
- `scripts/test-public-share-sql.sh`: disposable Docker PostgreSQL17, network none, без production credentials; bootstrap, новые миграции, **4 SQL-набора** profiles/planning_orders/event_members/public_share_v2 прошли. Проверены реальные SELECT/UPDATE/EXECUTE denials, RLS/search_path/grants, readonly narrow snapshot, immutable/revoke/168h/rate. Старое ожидание анонимного title в event SQL заменено ожиданием только neutral type/scope/role; остальные member/file assertions сохранены.
- Handler+real SQL integration: **6 PASS, 2 TODO**, параллельный confirm даёт одну ссылку; concurrent confirm/revoke не воскрешает отозванное, приватная правка не меняет DTO, публичная между preview/confirm запрещена, HMAC tamper/stranger/legacy отказ. Здесь Auth замокан, не полноценный Auth server.
- Все **5 существующих browser suites main** повторены: профили13, заказы20, Мой день16, SEO8, аналитика17 = **74**. Метрика: настоящий SDK в sandbox, collector перехвачен, кабинет/доставка не проверялись. Тестовые API во всех браузерных наборах перехватываются, реальные данные не затрагиваются.
- Новый browser suite: Chromium и WebKit, 320/375/390/768/1024/1440, нейтральные приглашения, preview/cancel/confirm/share, no persistent public DTO, no raw token/private sentinel в console, mobile overflow, keyboard focus/Escape и offline refusal. **14 Chromium +14 WebKit**; сценарии не подтверждают ещё отсутствующие triggers.

Не выполнены: full local Supabase/Deno Edge HTTP end-to-end, необратимость без fetch, concurrent direct records writes, тонкая гонка/truncate/restores/repeatable-read trigger-path, все lifecycle boundary combinations ровно на10мин/168ч с управляемым server clock, physical iPhone/Safari/VoiceOver, synthetic Storage signedURL TTL, platform logs/error collectors/APM провайдера и весь тест rollout production. UI/handler тесты не доказывают отсутствие URL в непросмотренных журналах платформы. У private records Auth sessions/файлов нет новых permissions. Пять старых audit-characterization тестов принадлежат PR №26, перенос/замена — этап E после отдельно разрешённой публикации.

## Полноразмерные скриншоты (синтетический QA)

| Экран | 390px | 1440px |
|---|---|---|
| Предпросмотр владельца | [Открыть](images/public-share-v2/preview-390.png) | [Открыть](images/public-share-v2/preview-1440.png) |
| Публичная программа | [Открыть](images/public-share-v2/public-390.png) | [Открыть](images/public-share-v2/public-1440.png) |

Это существующий дизайн main, не редизайн «Маршрут 2.0». Данные искусственные. На owner screenshot может быть виден private фон своей тестовой поездки; это не публичная страница.

## Конфигурация, будущая публикация и откат

Ничего не включать до отдельного согласования triggers, завершения их реализации/полной матрицы тестов и нового разрешения публикации.

- PUBLIC_SHARING_ENABLED по умолчанию отсутствует/false. PUBLIC_SHARE_HMAC_ACTIVE_KID — короткий id, PUBLIC_SHARE_HMAC_KEYS — JSON keyring base64url ключей ровно32 случайных байта, максимум8. Никаких примеров реальных ключей в отчёте. Хранить только в Supabase server environment. Секреты QA генерируются/используются локально, fixture keys не годятся для production.
- Ротация: добавить новый kid с сохранением старого → включить новый kid для выпуска → удалить старый только после последнего возможного выпуска старым preview (10 минут) +168часов +буфер rollout/часов. При компрометации удалить kid сразу, все его ссылки закрываются. Не возвращать legacy.
- Совместимость: старый Join требует отсутствующее теперь title и может показывать приглашение недействительным до обновления клиента; сами join RPC/права не меняются. Нельзя возвращать приватный title ради старого UI. Старый установленный JS также способен самостоятельно включить частное название в native share message; это нельзя исправить одним серверным отказом, нужен обновлённый клиент. Legacy URL при этом никогда не выдаёт программу. Учитывать окно обновления клиента при отдельном согласовании публикации.
- Future rollout: отдельное review SQL/конфигурации; изолированный полный QA; сначала закрытые DB/RPC + согласованная инвалидация + секреты с kill switch false, затем защищённый server как share (не дополнительный публичный QA endpoint), smoke tests → клиент → отдельно разрешённое включение. Старые shares не удалять/не мигрировать автоматически. Краткое прекращение выдачи новых ссылок допустимо.
- Rollback: PUBLIC_SHARING_ENABLED=false и/или точный P0 deny-handler из407583f; оставить private tombstones/таблицы/DB-защиту. Не DROP данные, не ослаблять RLS и не восстанавливать небезопасную v1/v3. Rollback UI не отменяет backend deny.
- После безопасной публикации — перенос в PR №26, повтор security tests, никакого merge редизайна до согласования.

Следующий шаг: отдельное согласование триггерного решения, затем его реализация и завершение заблокированных тестов. Разрешение на публикацию сейчас не запрашивается.
