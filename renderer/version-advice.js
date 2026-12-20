'use strict';

// Local, offline advisories. An absent entry is not a security verdict.
// Sources and the scope of each fix are listed in docs/version-advice.md.
function versionAdvice(version, language, snapshot = false) {
  const local = (ru, en, es) => ({ ru, en, es })[language] || ru;
  const result = (level, message) => ({ level, message: 'Minecraft ' + version + ' · ' + message });
  if (/^1\.16(?:\.[1-5])?$/.test(version) || /^1\.17(?:\.1)?$/.test(version) || version === '1.18') {
    const xml = version.startsWith('1.16');
    return result('security', local(
      'Не рекомендуем играть на этой версии. В старых сборках возможна уязвимость Log4j (CVE-2021-44228). ' +
        (xml ? 'Лаунчер применит конфигурацию Mojang.' : 'Лаунчер отключит подстановки в сообщениях Log4j.') +
        ' Моды могут менять защиту. Выберите актуальный стабильный выпуск и обновите моды.',
      'We advise against playing this version. Old builds may be affected by Log4j (CVE-2021-44228). ' +
        (xml ? 'The launcher will apply Mojang’s configuration.' : 'The launcher will disable Log4j message lookups.') +
        ' Mods can change this protection. Use a current stable release and update your mods.',
      'No recomendamos jugar esta versión. Algunas compilaciones antiguas pueden ser vulnerables a Log4j (CVE-2021-44228). ' +
        (xml ? 'Se aplicará la configuración de Mojang.' : 'Se desactivarán las búsquedas en mensajes de Log4j.') +
        ' Los mods pueden alterar la protección. Usa la versión estable actual y actualiza los mods.'));
  }
  if (version === '1.19.1') return result('warning', local(
    'Возможны отключения от сервера с защищённым чатом и вылет при открытии списка игроков. Исправлено в 1.19.2.',
    'Secure chat may disconnect you and the social interactions screen may crash. Fixed in 1.19.2.',
    'El chat seguro puede desconectarte y la pantalla de interacciones puede provocar un cierre. Corregido en 1.19.2.'));
  if (version === '1.20.3') return result('warning', local(
    'При повторном открытии мира могут исчезнуть предметы из узорчатых ваз. Сделайте копию мира и перейдите на 1.20.4 или новее.',
    'Decorated pots can lose items when you reopen a world. Back up your world and update to 1.20.4 or later.',
    'Las vasijas decoradas pueden perder objetos al reabrir el mundo. Haz una copia y usa 1.20.4 o posterior.'));
  if (version === '1.20.5') return result('warning', local(
    'При обновлении мира часть вещей в инвентаре ламы торговца может пропасть. Сделайте копию мира и используйте 1.20.6 или новее.',
    'Upgrading a world can lose items in trader llama inventories. Back up first and use 1.20.6 or later.',
    'Al actualizar el mundo pueden perderse objetos de las llamas del comerciante. Haz una copia y usa 1.20.6 o posterior.'));
  if (version === '1.21') return result('server', local(
    'Для серверов 1.21 известны критические сбои. Владельцам серверов стоит перейти на 1.21.1 или новее.',
    'Known critical crashes affect 1.21 servers. Server owners should update to 1.21.1 or later.',
    'Hay errores críticos en servidores 1.21. Se recomienda actualizar el servidor a 1.21.1 o posterior.'));
  if (snapshot || /(?:snapshot|^\d{2}w\d{2}[a-z]|-(?:pre|rc)-?\d)/i.test(version)) return result('preview', local(
    'Тестовая версия может повредить сохранения. Играйте на копии мира в отдельной сборке.',
    'Preview versions may damage saves. Use a copy of your world in a separate instance.',
    'Esta versión de prueba puede dañar mundos. Usa una copia en otra instancia.'));
  return result('neutral', local(
    'В локальном списке нет предупреждений для этой версии. Безопасность модов не проверена.',
    'No local advisories for this version. Mod security has not been checked.',
    'No hay avisos locales para esta versión. No se ha comprobado la seguridad de los mods.'));
}
if (typeof module !== 'undefined') module.exports = versionAdvice;
