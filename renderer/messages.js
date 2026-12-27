'use strict';
(function(scope){
  // Draft locales are tested here before becoming selectable in the launcher.
  const languages=['ru','en','es','de','fr','nl','kk','uk'];
  const catalog={
    updates:[
      {one:'Доступно {count} обновление',few:'Доступно {count} обновления',many:'Доступно {count} обновлений',other:'Доступно {count} обновления'},
      {one:'{count} update available',other:'{count} updates available'},
      {one:'{count} actualización disponible',other:'{count} actualizaciones disponibles'},
      {one:'{count} Update verfügbar',other:'{count} Updates verfügbar'},
      {one:'{count} mise à jour disponible',other:'{count} mises à jour disponibles'},
      {one:'{count} update beschikbaar',other:'{count} updates beschikbaar'},
      {one:'{count} жаңарту қолжетімді',other:'{count} жаңарту қолжетімді'},
      {one:'Доступне {count} оновлення',few:'Доступні {count} оновлення',many:'Доступно {count} оновлень',other:'Доступно {count} оновлення'}
    ],
    compare:['Сравнить','Compare','Comparar','Vergleichen','Comparer','Vergelijken','Салыстыру','Порівняти'],
    source:['Источник','Source','Origen','Quelle','Source','Bron','Дереккөз','Джерело'],
    restore:['Восстановить и отключить','Restore and disable','Restaurar y desactivar','Wiederherstellen und deaktivieren','Restaurer et désactiver','Herstellen en uitschakelen','Қалпына келтіру және өшіру','Відновити й вимкнути'],
    server:['Сервер','Server','Servidor','Server','Serveur','Server','Сервер','Сервер'],
    playServer:['Играть на сервере','Play on server','Jugar en el servidor','Auf dem Server spielen','Jouer sur le serveur','Op de server spelen','Серверде ойнау','Грати на сервері'],
    shared:['Общие настройки Minecraft','Shared Minecraft settings','Ajustes compartidos de Minecraft','Gemeinsame Minecraft-Einstellungen','Paramètres Minecraft partagés','Gedeelde Minecraft-instellingen','Minecraft ортақ баптаулары','Спільні налаштування Minecraft']
  };
  function locale(code){
    const lang=String(code).toLowerCase().split('-')[0];
    return languages.includes(lang)?lang:'en';
  }
  function message(code,key,params={}){
    const lang=locale(code),row=catalog[key];
    if(!Array.isArray(row))throw Error('Unknown message '+key);
    const value=row[languages.indexOf(lang)]??row[1];
    const format=new Intl.NumberFormat(lang);
    const template=typeof value==='string'?value:value[new Intl.PluralRules(lang).select(params.count)]||value.other;
    return template.replace(/\{(\w+)\}/g,(_,name)=>{
      if(!Object.hasOwn(params,name))throw Error('Missing '+name);
      return typeof params[name]==='number'?format.format(params[name]):String(params[name]);
    });
  }
  scope.launcherMessages={languages,catalog,message,
    date:(lang,date)=>new Intl.DateTimeFormat(locale(lang),{dateStyle:'medium'}).format(date),
    number:(lang,n)=>new Intl.NumberFormat(locale(lang),{maximumFractionDigits:1}).format(n)};
})(typeof window==='undefined'?module.exports:window);
