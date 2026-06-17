/* ============================================================
   FOOTBALLIQ — PART 2
   ONBOARDING FLOW — COUNTRY & PLAYER SELECTION
   Loads after app.js and auth.js. Gates app access until
   both favorite country and player are chosen.
   ============================================================ */
(function () {
  'use strict';

  var ONBOARDING_KEY = 'footballiq_onboarding';

  /* Wikipedia APIs */
  var WP_API = 'https://en.wikipedia.org/w/api.php?action=query&prop=pageimages&format=json&pithumbsize=600&origin=*&titles=';
  var WP_REST_BASE = 'https://en.wikipedia.org/api/rest_v1/page/summary/';
  var _photoCache = {};

  /* Exact Wikipedia article titles to avoid disambiguation */
  var PLAYER_WIKI = {
    messi:      'Lionel_Messi',
    ronaldo:    'Cristiano_Ronaldo',
    neymar:     'Neymar',
    debruyne:   'Kevin_De_Bruyne',
    modric:     'Luka_Modrić',
    haaland:    'Erling_Haaland',
    mbappe:     'Kylian_Mbappé',
    wirtz:      'Florian_Wirtz',
    musiala:    'Jamal_Musiala',
    kane:       'Harry_Kane_(footballer)',
    olise:      'Michael_Olise',
    raphinha:   'Raphinha_(footballer)',
    guler:      'Arda_Güler',
    vandijk:    'Virgil_van_Dijk',
    yamal:      'Lamine_Yamal',
    bellingham: 'Jude_Bellingham',
    rice:       'Declan_Rice',
    isak:       'Alexander_Isak'
  };

  /* Generic silhouette for fallback when no photo is available */
  var PLAYER_SILHOUETTE = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 130"><circle cx="50" cy="28" r="18" fill="rgba(255,255,255,0.15)"/><path d="M20 130 Q20 75 50 70 Q80 75 80 130Z" fill="rgba(255,255,255,0.15)"/></svg>');

  function flagImgUrl(code) {
    var s = { ENG: 'gb-eng', SCT: 'gb-sct', WLS: 'gb-wls' };
    return 'https://flagcdn.com/w160/' + (s[code] || code.toLowerCase()) + '.png';
  }

  function hexToRgba(hex, alpha) {
    var r = parseInt((hex || '#00e676').slice(1, 3), 16) || 0;
    var g = parseInt((hex || '#00e676').slice(3, 5), 16) || 0;
    var b = parseInt((hex || '#00e676').slice(5, 7), 16) || 0;
    return 'rgba(' + r + ',' + g + ',' + b + ',' + alpha + ')';
  }

  function fetchAllPlayerPhotos() {
    PLAYERS.forEach(function (p) {
      if (_photoCache[p.id] !== undefined) return;
      _photoCache[p.id] = null; // mark in-flight
      var wikiTitle = PLAYER_WIKI[p.id] || p.name;
      // Stage 1: REST summary API (higher quality originalimage)
      fetch(WP_REST_BASE + encodeURIComponent(wikiTitle))
        .then(function (r) { return r.ok ? r.json() : Promise.reject(r.status); })
        .then(function (data) {
          var url = (data.originalimage && data.originalimage.source) ||
                    (data.thumbnail && data.thumbnail.source);
          if (url) { _photoCache[p.id] = url; updateCardPhoto(p.id, url); }
          else { return Promise.reject('no-image'); }
        })
        .catch(function () {
          // Stage 2: query API fallback
          fetch(WP_API + encodeURIComponent(wikiTitle))
            .then(function (r) { return r.json(); })
            .then(function (data) {
              var pages = data.query && data.query.pages;
              if (!pages) return;
              var page = pages[Object.keys(pages)[0]];
              var url = page && page.thumbnail && page.thumbnail.source;
              if (url) { _photoCache[p.id] = url; updateCardPhoto(p.id, url); }
            })
            .catch(function () {});
        });
    });
  }

  function updateCardPhoto(id, url) {
    if (!url) return;
    var card = document.getElementById('obPCard_' + id);
    if (card) {
      var img = card.querySelector('.ob-pcard-photo');
      /* getAttribute returns '' for src="", img.src resolves to page URL */
      if (img && !img.getAttribute('src')) { img.src = url; }
    }
    if (_state.player && _state.player.id === id) {
      var di = $('obDetailPhotoImg');
      if (di) { di.style.display = ''; di.src = url; }
    }
  }

  window.onCardPhotoLoad = function (img) {
    img.classList.add('loaded');
    var art = img.closest('.ob-pcard-art');
    if (art) art.classList.add('photo-loaded');
  };

  window.onCardPhotoError = function (img) {
    var art = img.closest('.ob-pcard-art');
    if (art) art.classList.add('photo-error');
    img.removeAttribute('onerror'); // prevent recursion if silhouette fails
    img.src = PLAYER_SILHOUETTE;
    img.classList.add('loaded');
    if (art) art.classList.add('photo-loaded');
  };

  /* ----------------------------------------------------------
     FIFA WORLD CUP NATIONS
     ---------------------------------------------------------- */
  var FIFA_COUNTRIES = [
    /* CONMEBOL */
    { name: 'Argentina',     code: 'AR', flag: '🇦🇷', conf: 'CONMEBOL' },
    { name: 'Brazil',        code: 'BR', flag: '🇧🇷', conf: 'CONMEBOL' },
    { name: 'Uruguay',       code: 'UY', flag: '🇺🇾', conf: 'CONMEBOL' },
    { name: 'Colombia',      code: 'CO', flag: '🇨🇴', conf: 'CONMEBOL' },
    { name: 'Chile',         code: 'CL', flag: '🇨🇱', conf: 'CONMEBOL' },
    { name: 'Ecuador',       code: 'EC', flag: '🇪🇨', conf: 'CONMEBOL' },
    { name: 'Peru',          code: 'PE', flag: '🇵🇪', conf: 'CONMEBOL' },
    { name: 'Paraguay',      code: 'PY', flag: '🇵🇾', conf: 'CONMEBOL' },
    { name: 'Bolivia',       code: 'BO', flag: '🇧🇴', conf: 'CONMEBOL' },
    { name: 'Venezuela',     code: 'VE', flag: '🇻🇪', conf: 'CONMEBOL' },
    /* UEFA */
    { name: 'England',       code: 'ENG', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿', conf: 'UEFA' },
    { name: 'France',        code: 'FR', flag: '🇫🇷', conf: 'UEFA' },
    { name: 'Germany',       code: 'DE', flag: '🇩🇪', conf: 'UEFA' },
    { name: 'Spain',         code: 'ES', flag: '🇪🇸', conf: 'UEFA' },
    { name: 'Italy',         code: 'IT', flag: '🇮🇹', conf: 'UEFA' },
    { name: 'Netherlands',   code: 'NL', flag: '🇳🇱', conf: 'UEFA' },
    { name: 'Portugal',      code: 'PT', flag: '🇵🇹', conf: 'UEFA' },
    { name: 'Belgium',       code: 'BE', flag: '🇧🇪', conf: 'UEFA' },
    { name: 'Croatia',       code: 'HR', flag: '🇭🇷', conf: 'UEFA' },
    { name: 'Denmark',       code: 'DK', flag: '🇩🇰', conf: 'UEFA' },
    { name: 'Switzerland',   code: 'CH', flag: '🇨🇭', conf: 'UEFA' },
    { name: 'Austria',       code: 'AT', flag: '🇦🇹', conf: 'UEFA' },
    { name: 'Poland',        code: 'PL', flag: '🇵🇱', conf: 'UEFA' },
    { name: 'Sweden',        code: 'SE', flag: '🇸🇪', conf: 'UEFA' },
    { name: 'Norway',        code: 'NO', flag: '🇳🇴', conf: 'UEFA' },
    { name: 'Serbia',        code: 'RS', flag: '🇷🇸', conf: 'UEFA' },
    { name: 'Ukraine',       code: 'UA', flag: '🇺🇦', conf: 'UEFA' },
    { name: 'Turkey',        code: 'TR', flag: '🇹🇷', conf: 'UEFA' },
    { name: 'Czech Republic',code: 'CZ', flag: '🇨🇿', conf: 'UEFA' },
    { name: 'Hungary',       code: 'HU', flag: '🇭🇺', conf: 'UEFA' },
    { name: 'Romania',       code: 'RO', flag: '🇷🇴', conf: 'UEFA' },
    { name: 'Scotland',      code: 'SCT', flag: '🏴󠁧󠁢󠁳󠁣󠁴󠁿', conf: 'UEFA' },
    { name: 'Wales',         code: 'WLS', flag: '🏴󠁧󠁢󠁷󠁬󠁳󠁿', conf: 'UEFA' },
    { name: 'Ireland',       code: 'IE', flag: '🇮🇪', conf: 'UEFA' },
    { name: 'Greece',        code: 'GR', flag: '🇬🇷', conf: 'UEFA' },
    { name: 'Slovakia',      code: 'SK', flag: '🇸🇰', conf: 'UEFA' },
    { name: 'Albania',       code: 'AL', flag: '🇦🇱', conf: 'UEFA' },
    { name: 'Slovenia',      code: 'SI', flag: '🇸🇮', conf: 'UEFA' },
    { name: 'Georgia',       code: 'GE', flag: '🇬🇪', conf: 'UEFA' },
    /* CAF */
    { name: 'Morocco',       code: 'MA', flag: '🇲🇦', conf: 'CAF' },
    { name: 'Senegal',       code: 'SN', flag: '🇸🇳', conf: 'CAF' },
    { name: 'Nigeria',       code: 'NG', flag: '🇳🇬', conf: 'CAF' },
    { name: 'Ghana',         code: 'GH', flag: '🇬🇭', conf: 'CAF' },
    { name: 'Egypt',         code: 'EG', flag: '🇪🇬', conf: 'CAF' },
    { name: 'Ivory Coast',   code: 'CI', flag: '🇨🇮', conf: 'CAF' },
    { name: 'Cameroon',      code: 'CM', flag: '🇨🇲', conf: 'CAF' },
    { name: 'Algeria',       code: 'DZ', flag: '🇩🇿', conf: 'CAF' },
    { name: 'Tunisia',       code: 'TN', flag: '🇹🇳', conf: 'CAF' },
    { name: 'South Africa',  code: 'ZA', flag: '🇿🇦', conf: 'CAF' },
    /* AFC */
    { name: 'Japan',         code: 'JP', flag: '🇯🇵', conf: 'AFC' },
    { name: 'South Korea',   code: 'KR', flag: '🇰🇷', conf: 'AFC' },
    { name: 'Australia',     code: 'AU', flag: '🇦🇺', conf: 'AFC' },
    { name: 'Iran',          code: 'IR', flag: '🇮🇷', conf: 'AFC' },
    { name: 'Saudi Arabia',  code: 'SA', flag: '🇸🇦', conf: 'AFC' },
    { name: 'Qatar',         code: 'QA', flag: '🇶🇦', conf: 'AFC' },
    /* CONCACAF */
    { name: 'United States', code: 'US', flag: '🇺🇸', conf: 'CONCACAF' },
    { name: 'Mexico',        code: 'MX', flag: '🇲🇽', conf: 'CONCACAF' },
    { name: 'Canada',        code: 'CA', flag: '🇨🇦', conf: 'CONCACAF' },
    { name: 'Costa Rica',    code: 'CR', flag: '🇨🇷', conf: 'CONCACAF' },
    { name: 'Panama',        code: 'PA', flag: '🇵🇦', conf: 'CONCACAF' },
    { name: 'Jamaica',       code: 'JM', flag: '🇯🇲', conf: 'CONCACAF' },
    { name: 'Honduras',      code: 'HN', flag: '🇭🇳', conf: 'CONCACAF' },
    /* OFC */
    { name: 'New Zealand',   code: 'NZ', flag: '🇳🇿', conf: 'OFC' }
  ];

  /* ----------------------------------------------------------
     FEATURED PLAYERS DATA
     ---------------------------------------------------------- */
  var PLAYERS = [
    {
      id: 'messi',
      name: 'Lionel Messi',
      nationality: 'Argentina', flag: '🇦🇷',
      position: 'Forward', posIcon: '⚡',
      club: 'Inter Miami CF', jerseyNum: 10,
      artFrom: '#5f9ea0', artTo: '#0d4f8a',
      accentColor: '#74b9ff',
      stats: { goals: 841, assists: 379, caps: 189, trophies: 44 },
      trophies: ['FIFA World Cup 2022 🏆', 'Copa América 2021 🏆', 'UEFA Champions League ×4 🏆', 'La Liga ×10', 'Copa del Rey ×7', 'Leagues Cup 2023'],
      awards: ["Ballon d'Or ×8 (2009,10,11,12,15,19,21,23)", 'FIFA Best Player ×2', 'Golden Boot ×6', 'UEFA Player of the Year ×3'],
      honors: ['World Cup Golden Ball 2022', 'Copa América Best Player 2021', 'All-Time La Liga top scorer', '100+ international goals']
    },
    {
      id: 'ronaldo',
      name: 'Cristiano Ronaldo',
      nationality: 'Portugal', flag: '🇵🇹',
      position: 'Forward', posIcon: '🚀',
      club: 'Al Nassr', jerseyNum: 7,
      artFrom: '#8b0000', artTo: '#1a1a2e',
      accentColor: '#ff6b81',
      stats: { goals: 900, assists: 241, caps: 219, trophies: 34 },
      trophies: ['UEFA Euro 2016 🏆', 'UEFA Nations League 2019 🏆', 'UEFA Champions League ×5 🏆', 'Premier League ×3', 'La Liga ×3', 'Serie A ×2'],
      awards: ["Ballon d'Or ×5 (2008,13,14,16,17)", 'FIFA Best Player ×2', 'Golden Boot ×4', 'UEFA Player of the Year ×3'],
      honors: ['All-time international top scorer (900+ goals)', 'First to score at 5 World Cups', 'UEFA Euro all-time top scorer', 'Most Champions League goals ever']
    },
    {
      id: 'neymar',
      name: 'Neymar Jr',
      nationality: 'Brazil', flag: '🇧🇷',
      position: 'Forward', posIcon: '💫',
      club: 'Al Hilal', jerseyNum: 10,
      artFrom: '#1a6632', artTo: '#1a1a00',
      accentColor: '#FDCB6E',
      stats: { goals: 431, assists: 287, caps: 128, trophies: 31 },
      trophies: ['Copa América 2019 🏆', 'UEFA Champions League 2015 🏆', 'Olympic Gold 2016 🏅', 'La Liga ×3', 'Ligue 1 ×5'],
      awards: ['South American Player of Year ×2', 'UCL Top Scorer 2015', 'Confederations Cup Golden Boot 2013', 'Copa Libertadores MVP 2011'],
      honors: ['Most capped active Brazilian', '77+ Brazil international goals', 'Record PSG transfer (€222M)', 'Most dribbles in UCL history']
    },
    {
      id: 'debruyne',
      name: 'Kevin De Bruyne',
      nationality: 'Belgium', flag: '🇧🇪',
      position: 'Midfielder', posIcon: '🎯',
      club: 'Manchester City', jerseyNum: 17,
      artFrom: '#2c1810', artTo: '#0d0d3d',
      accentColor: '#fdcb6e',
      stats: { goals: 115, assists: 230, caps: 97, trophies: 20 },
      trophies: ['UEFA Champions League 2023 🏆', 'Premier League ×6 🏆', 'FA Cup ×2', 'League Cup ×4', 'Club World Cup 2023'],
      awards: ["PFA Players' Player of the Year ×2", 'Premier League Player of the Season ×2', 'UEFA Squad of the Year ×4', 'FWA Footballer of the Year 2020'],
      honors: ['Premier League single-season assist record (20)', 'Most Premier League assists all-time', 'Belgium all-time assist record', 'Best playmaker stats worldwide 2019–23']
    },
    {
      id: 'modric',
      name: 'Luka Modrić',
      nationality: 'Croatia', flag: '🇭🇷',
      position: 'Midfielder', posIcon: '👑',
      club: 'Real Madrid', jerseyNum: 10,
      artFrom: '#8b0000', artTo: '#1c1c3d',
      accentColor: '#e17055',
      stats: { goals: 118, assists: 161, caps: 180, trophies: 28 },
      trophies: ['UEFA Champions League ×6 🏆', 'La Liga ×3', 'Copa del Rey ×2', 'World Cup Runner-Up 2018 🥈', 'UEFA Nations League Finals 2023'],
      awards: ["Ballon d'Or 2018", 'FIFA Best Player 2018', 'UEFA Player of the Year 2018', 'World Cup Golden Ball 2018'],
      honors: ['Oldest Ballon d\'Or winner (33 years old)', 'First non-Messi/Ronaldo Ballon d\'Or in 12 years', 'Croatia\'s greatest player ever', 'UCL Final Man of the Match 2014']
    },
    {
      id: 'haaland',
      name: 'Erling Haaland',
      nationality: 'Norway', flag: '🇳🇴',
      position: 'Striker', posIcon: '💥',
      club: 'Manchester City', jerseyNum: 9,
      artFrom: '#6b0000', artTo: '#001a33',
      accentColor: '#d63031',
      stats: { goals: 295, assists: 65, caps: 36, trophies: 8 },
      trophies: ['UEFA Champions League 2023 🏆', 'Premier League ×2 🏆', 'FA Cup 2023', 'Club World Cup 2023'],
      awards: ['Premier League Player of the Season 2023', 'UCL Top Scorer 2023', 'Premier League Golden Boot (record 36 goals)', 'UEFA Champions League Final MotM 2023'],
      honors: ['Fastest 50 Premier League goals (48 games)', 'UCL record: most goals in a season', 'All-time fastest 100 Bundesliga goals', 'Guinness Record: fastest hat-trick in CL']
    },
    {
      id: 'mbappe',
      name: 'Kylian Mbappé',
      nationality: 'France', flag: '🇫🇷',
      position: 'Forward', posIcon: '⚡',
      club: 'Real Madrid', jerseyNum: 7,
      artFrom: '#002147', artTo: '#4a0080',
      accentColor: '#74b9ff',
      stats: { goals: 389, assists: 175, caps: 93, trophies: 26 },
      trophies: ['FIFA World Cup 2018 🏆', 'UEFA Nations League 2021 🏆', 'La Liga 2024/25 🏆', 'Ligue 1 ×6', 'Coupe de France ×5'],
      awards: ['World Cup Golden Boot 2022', 'World Cup Best Young Player 2018', 'Ligue 1 Player of Season ×4', 'FIFA FIFPro World XI ×5'],
      honors: ['PSG all-time top scorer', 'World Cup final hat-trick 2022', 'Youngest French scorer at World Cup', '2nd fastest to 50 UCL goals']
    },
    {
      id: 'wirtz',
      name: 'Florian Wirtz',
      nationality: 'Germany', flag: '🇩🇪',
      position: 'Attacking Mid', posIcon: '🌟',
      club: 'Bayer Leverkusen', jerseyNum: 10,
      artFrom: '#1a0000', artTo: '#1a1a00',
      accentColor: '#e17055',
      stats: { goals: 84, assists: 91, caps: 28, trophies: 3 },
      trophies: ['Bundesliga 2023/24 (unbeaten) 🏆', 'DFB-Pokal 2024 🏆', 'UEFA Europa League Final 2024'],
      awards: ['Bundesliga Player of Season 2024', 'Europa League Player of Tournament 2024', 'Kicker Player of the Year 2024', 'German Footballer of the Year 2024'],
      honors: ['Youngest Bundesliga scorer (Leverkusen record)', 'Mastermind of unbeaten Bundesliga season', 'Most goal involvements in Bundesliga 2023/24', 'Euro 2024 host standout performer']
    },
    {
      id: 'musiala',
      name: 'Jamal Musiala',
      nationality: 'Germany', flag: '🇩🇪',
      position: 'Attacking Mid', posIcon: '✨',
      club: 'Bayern Munich', jerseyNum: 42,
      artFrom: '#6b0000', artTo: '#0d0d0d',
      accentColor: '#ff7675',
      stats: { goals: 81, assists: 80, caps: 46, trophies: 11 },
      trophies: ['Bundesliga ×4 🏆', 'DFB-Pokal ×2 🏆', 'DFL-Supercup ×3', 'UEFA Super Cup 2020'],
      awards: ['Bundesliga Player of Season 2022/23', 'UCL Squad of the Season', 'Kicker Player of the Year 2023', 'Bundesliga top assist provider 2022/23'],
      honors: ['Youngest to 50 Bundesliga goals', 'Highest dribble success rate Bundesliga', 'Euro 2024 standout for Germany', "Called 'magic Musiala' by Bundesliga fans"]
    },
    {
      id: 'kane',
      name: 'Harry Kane',
      nationality: 'England', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿',
      position: 'Striker', posIcon: '🎯',
      club: 'Bayern Munich', jerseyNum: 9,
      artFrom: '#1a1a2e', artTo: '#16213e',
      accentColor: '#74b9ff',
      stats: { goals: 368, assists: 140, caps: 100, trophies: 2 },
      trophies: ['Bundesliga 2024/25 🏆', 'World Cup Golden Boot 2018 🥇', 'PL Golden Boot ×3'],
      awards: ['Premier League Golden Boot ×3', 'European Golden Shoe nominee ×2', "PFA Players' Player of Year 2021", 'World Cup Golden Boot 2018'],
      honors: ['England all-time top scorer (100+ goals)', 'Tottenham all-time top scorer', 'One of 5 players with 100+ international goals', 'World Cup 2018 star']
    },
    {
      id: 'olise',
      name: 'Michael Olise',
      nationality: 'France', flag: '🇫🇷',
      position: 'Winger', posIcon: '🔥',
      club: 'Bayern Munich', jerseyNum: 7,
      artFrom: '#00008b', artTo: '#4b0082',
      accentColor: '#a29bfe',
      stats: { goals: 58, assists: 62, caps: 8, trophies: 3 },
      trophies: ['Bundesliga 2024/25 🏆', 'DFB-Pokal 2024/25 🏆', 'Crystal Palace Run 2022'],
      awards: ['Bundesliga top scorer race 2024/25', 'France Senior International debut 2024', 'Crystal Palace Player of Year 2023', 'PL Young Player of the Month ×3'],
      honors: ['Record €60M sale to Bayern Munich 2024', 'Fastest 15 PL goal contributions in history', 'Euro 2024 France squad revelation', 'Most direct winger in world football stats']
    },
    {
      id: 'raphinha',
      name: 'Raphinha',
      nationality: 'Brazil', flag: '🇧🇷',
      position: 'Winger', posIcon: '💫',
      club: 'FC Barcelona', jerseyNum: 11,
      artFrom: '#003380', artTo: '#4a0080',
      accentColor: '#a29bfe',
      stats: { goals: 98, assists: 87, caps: 46, trophies: 5 },
      trophies: ['Copa América 2024 🏆', 'La Liga 2022/23 🏆', 'Copa del Rey 2021/22 🏆', 'Supercopa de España ×2'],
      awards: ['Copa América 2024 star performer', 'La Liga Player of Month ×2', 'Leeds Player of the Year 2022', 'Barcelona UCL Top Scorer 2023/24'],
      honors: ['Copa América 2024 decisive performer', "Barcelona's most explosive winger since Neymar", 'Debut PL season: 11G+3A for Leeds', 'Came from 2024 Copa as tournament star']
    },
    {
      id: 'guler',
      name: 'Arda Güler',
      nationality: 'Turkey', flag: '🇹🇷',
      position: 'Attacking Mid', posIcon: '⭐',
      club: 'Real Madrid', jerseyNum: 15,
      artFrom: '#8b0000', artTo: '#1a1a00',
      accentColor: '#fdcb6e',
      stats: { goals: 28, assists: 21, caps: 20, trophies: 3 },
      trophies: ['La Liga 2023/24 🏆', 'UEFA Champions League 2023/24 🏆', 'Supercopa de España 2024'],
      awards: ['Most long-range goals La Liga 2024', 'Euro 2024 Turkey key performer', 'Fenerbahçe youngest ever scorer (record)', "Real Madrid La Liga debut goal (youngest)"],
      honors: ["Called 'Turkish Messi' since age 15", 'Youngest Turkish scorer in La Liga', 'Euro 2024: 3 goals in group stage at 19', 'Real Madrid signed him at 18']
    },
    {
      id: 'vandijk',
      name: 'Virgil van Dijk',
      nationality: 'Netherlands', flag: '🇳🇱',
      position: 'Centre-Back', posIcon: '🛡️',
      club: 'Liverpool', jerseyNum: 4,
      artFrom: '#8b0000', artTo: '#2d2d2d',
      accentColor: '#d63031',
      stats: { goals: 52, assists: 26, caps: 73, trophies: 9 },
      trophies: ['UEFA Champions League 2019 🏆', 'Premier League 2020 🏆', 'Club World Cup 2019 🏆', 'FA Cup 2022', 'League Cup 2022, 2024'],
      awards: ['UCL Defender of Tournament 2019', 'UEFA Player of the Year 2019', "Ballon d'Or runner-up 2019", "PFA Players' Player of the Year 2019"],
      honors: ['First defender nominated Ballon d\'Or in decades', 'Liverpool\'s best ever CB (fan polls)', 'Netherlands captain and leader', 'Defined the modern ball-playing CB']
    },
    {
      id: 'yamal',
      name: 'Lamine Yamal',
      nationality: 'Spain', flag: '🇪🇸',
      position: 'Winger', posIcon: '🌠',
      club: 'FC Barcelona', jerseyNum: 19,
      artFrom: '#8b0000', artTo: '#1a1a00',
      accentColor: '#fdcb6e',
      stats: { goals: 34, assists: 42, caps: 25, trophies: 4 },
      trophies: ['UEFA Euro 2024 🏆', 'La Liga 2022/23 🏆', 'Copa del Rey 2024/25 🏆', 'Supercopa de España 2024'],
      awards: ['UEFA Euro 2024 Young Player of Tournament', 'UEFA Nations League Best Young Player 2024', 'La Liga Young Player of Season 2023/24', 'Golden Boy Award 2024'],
      honors: ['Youngest ever scorer at UEFA Euros (16)', 'Youngest La Liga player in history', 'Born Dec 13 2007 — same day as WC final', 'Euro 2024 semi-final goal at 16 vs France']
    },
    {
      id: 'bellingham',
      name: 'Jude Bellingham',
      nationality: 'England', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿',
      position: 'Midfielder', posIcon: '🎯',
      club: 'Real Madrid', jerseyNum: 5,
      artFrom: '#1a0050', artTo: '#0d001a',
      accentColor: '#a29bfe',
      stats: { goals: 67, assists: 55, caps: 42, trophies: 5 },
      trophies: ['La Liga 2023/24 🏆', 'UEFA Champions League 2023/24 🏆', 'Supercopa de España 2024', 'UEFA Super Cup 2022'],
      awards: ['La Liga Player of Month ×3', 'Golden Boy Award 2023', 'UCL Best XI 2024', 'Bundesliga Player of Season 2022/23'],
      honors: ['Most expensive English player (€103M 2023)', 'First Real Madrid player to score on La Liga debut since 1986', "Real Madrid's top-scoring midfielder 2023/24", 'England Euro 2024 standout']
    },
    {
      id: 'rice',
      name: 'Declan Rice',
      nationality: 'England', flag: '🏴󠁧󠁢󠁥󠁮󠁧󠁿',
      position: 'Def. Midfielder', posIcon: '💪',
      club: 'Arsenal', jerseyNum: 41,
      artFrom: '#8b0000', artTo: '#1a1a00',
      accentColor: '#d63031',
      stats: { goals: 38, assists: 52, caps: 62, trophies: 5 },
      trophies: ['Europa League 2023 🏆', 'UEFA Conference League 2023 🏆', 'Community Shield 2023', 'Arsenal FA Cup finalist 2024'],
      awards: ['Arsenal Player of Season 2023/24', 'Europa League Best Player 2023', 'West Ham Player of Year ×4', 'England Player of Year 2022'],
      honors: ['Most expensive def. midfielder (£105M 2023)', 'Arsenal complete box-to-box engine', 'England vice-captain', 'Europa League winner West Ham 2023']
    },
    {
      id: 'isak',
      name: 'Alexander Isak',
      nationality: 'Sweden', flag: '🇸🇪',
      position: 'Striker', posIcon: '⚡',
      club: 'Newcastle United', jerseyNum: 14,
      artFrom: '#003380', artTo: '#1a1a00',
      accentColor: '#FDCB6E',
      stats: { goals: 128, assists: 48, caps: 54, trophies: 1 },
      trophies: ['Real Sociedad Copa del Rey runner-up 2023', 'Swedish Cup winner'],
      awards: ['PL Player of Month (April 2024)', 'Newcastle top scorer 2022/23, 2023/24', 'Real Sociedad Player of Year 2022', 'Swedish Footballer of Year 2023'],
      honors: ['Sweden all-time top scorer (active)', "Newcastle's record single-season goals (2024)", 'Most expensive Swedish player (£63M)', 'Youngest Swede to score at World Cup']
    }
  ];

  /* ----------------------------------------------------------
     STORAGE HELPERS
     ---------------------------------------------------------- */
  function readJSON(key, fallback) {
    try { var r = localStorage.getItem(key); return r ? JSON.parse(r) : fallback; }
    catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) {}
  }

  /* ----------------------------------------------------------
     ONBOARDING STATE
     ---------------------------------------------------------- */
  var _state = {
    country: null,   // { name, code, flag, conf }
    player: null,    // player object
    confFilter: 'ALL',
    carouselOffset: 0,
    particleTimer: null
  };

  function needsOnboarding(userId) {
    if (!userId) return false;
    var data = readJSON(ONBOARDING_KEY, {});
    return !(data[userId] && data[userId].completed);
  }

  function markComplete(userId) {
    var data = readJSON(ONBOARDING_KEY, {});
    data[userId] = {
      completed: true,
      country: _state.country,
      player: { id: _state.player.id, name: _state.player.name },
      ts: Date.now()
    };
    writeJSON(ONBOARDING_KEY, data);
  }

  /* ----------------------------------------------------------
     DOM HELPERS
     ---------------------------------------------------------- */
  function $(id) { return document.getElementById(id); }
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ----------------------------------------------------------
     SHOW / HIDE
     ---------------------------------------------------------- */
  function show() {
    var el = $('onboardingScreen');
    if (!el) return;
    el.classList.add('open');
    document.body.classList.add('ob-locked');
    renderCountries('');
    renderCarousel();
    fetchAllPlayerPhotos();
    startParticleCanvas();
    // Reset to step 1
    goStep(1);
  }

  function hide() {
    var el = $('onboardingScreen');
    if (!el) return;
    el.classList.remove('open');
    document.body.classList.remove('ob-locked');
    stopParticleCanvas();
    if (typeof showPage === 'function') {
      var active = document.querySelector('.page.active');
      var name = (active && active.id.indexOf('page-') === 0) ? active.id.slice(5) : 'dashboard';
      showPage(name);
    }
  }

  /* ----------------------------------------------------------
     STEP NAVIGATION
     ---------------------------------------------------------- */
  function goStep(n) {
    var p1 = $('obPanel1'), p2 = $('obPanel2');
    var d1 = $('obStepDot1'), d2 = $('obStepDot2');
    var conn = $('obStepConn');

    if (n === 1) {
      p2 && p2.classList.remove('active');
      p1 && p1.classList.add('active');
      d1 && d1.classList.add('active');
      d1 && d1.classList.remove('done');
      d2 && d2.classList.remove('active', 'done');
      conn && conn.classList.remove('done');
    } else {
      p1 && p1.classList.remove('active');
      p2 && p2.classList.add('active');
      d1 && d1.classList.remove('active');
      d1 && d1.classList.add('done');
      d2 && d2.classList.add('active');
      conn && conn.classList.add('done');
      // Scroll carousel to show selected or start
      setTimeout(function () { updateCarouselTransform(); }, 100);
    }
  }

  /* Global handlers */
  window.obGoStep2 = function () { if (_state.country) goStep(2); };
  window.obGoStep1 = function () { goStep(1); };

  /* ----------------------------------------------------------
     STEP 1: COUNTRY SELECTION
     ---------------------------------------------------------- */
  var _confFilter = 'ALL';
  var _countrySearch = '';

  function renderCountries(search) {
    _countrySearch = (search || '').toLowerCase().trim();
    var grid = $('obCountryGrid');
    if (!grid) return;
    var q = _countrySearch;
    var filtered = FIFA_COUNTRIES.filter(function (c) {
      var nameMatch = c.name.toLowerCase().indexOf(q) !== -1;
      var confMatch = _confFilter === 'ALL' || c.conf === _confFilter;
      return nameMatch && confMatch;
    });
    // stagger animation index
    if (!filtered.length) {
      grid.innerHTML = '<div class="ob-no-results">No countries found for "' + esc(search) + '"</div>';
      return;
    }
    grid.innerHTML = filtered.map(function (c, i) {
      var sel = _state.country && _state.country.code === c.code ? ' selected' : '';
      return (
        '<div class="ob-country-card' + sel + '" ' +
          'style="animation-delay:' + Math.min(i * 0.025, 0.6) + 's" ' +
          'onclick="obSelectCountry(\'' + esc(c.code) + '\')" ' +
          'title="' + esc(c.name) + '">' +
          '<div class="ob-country-flag-wrap">' +
            '<img class="ob-country-flag-img" src="' + flagImgUrl(c.code) + '" alt="" loading="lazy" ' +
              'onerror="this.style.display=\'none\';var fb=this.nextElementSibling;if(fb)fb.style.display=\'block\'">' +
            '<span class="ob-flag-fb" style="display:none">' + c.flag + '</span>' +
          '</div>' +
          '<div class="ob-country-name">' + esc(c.name) + '</div>' +
          '<span class="ob-country-conf-tag">' + esc(c.conf) + '</span>' +
        '</div>'
      );
    }).join('');
  }

  window.obSearchCountries = function (val) {
    var clr = $('obSearchClear');
    if (clr) clr.style.display = val ? 'flex' : 'none';
    renderCountries(val);
  };
  window.obClearSearch = function () {
    var inp = $('obCountrySearch');
    if (inp) { inp.value = ''; inp.focus(); }
    var clr = $('obSearchClear');
    if (clr) clr.style.display = 'none';
    renderCountries('');
  };
  window.obSetConf = function (conf) {
    _confFilter = conf;
    // update chip states
    document.querySelectorAll('.ob-conf-chip').forEach(function (el) {
      el.classList.toggle('active', el.dataset.conf === conf);
    });
    renderCountries(_countrySearch);
  };

  window.obSelectCountry = function (code) {
    var c = FIFA_COUNTRIES.filter(function (x) { return x.code === code; })[0];
    if (!c) return;
    _state.country = c;
    // update cards
    document.querySelectorAll('.ob-country-card').forEach(function (el) {
      var elCode = el.getAttribute('onclick').match(/'([^']+)'/)[1];
      el.classList.toggle('selected', elCode === code);
    });
    // update footer preview
    var preview = $('obCountryPreview');
    if (preview) {
      preview.innerHTML =
        '<span class="ob-prev-flag">' + c.flag + '</span>' +
        '<span>Selected: <span class="ob-prev-name">' + esc(c.name) + '</span></span>';
      preview.style.display = 'flex';
    }
    // enable next button
    var btn = $('obNextBtn');
    if (btn) btn.disabled = false;
  };

  /* ----------------------------------------------------------
     STEP 2: PLAYER CAROUSEL
     ---------------------------------------------------------- */
  var CARD_W = 184; // px
  var CARD_GAP = 14; // px

  function renderCarousel() {
    var track = $('obCarouselTrack');
    if (!track) return;
    track.innerHTML = PLAYERS.map(function (p, i) {
      var isActive = _state.player && _state.player.id === p.id ? ' active' : '';
      var photoSrc = _photoCache[p.id] || '';
      return (
        '<div class="ob-player-card' + isActive + '" data-id="' + esc(p.id) + '" ' +
          'id="obPCard_' + esc(p.id) + '" ' +
          'style="--card-glow:' + hexToRgba(p.accentColor, .28) + '" ' +
          'onclick="obSelectPlayer(\'' + esc(p.id) + '\')">' +
          '<div class="ob-pcard-art' + (photoSrc ? ' photo-loaded' : '') + '">' +
            '<div class="ob-pcard-art-bg" style="background:linear-gradient(145deg,' + p.artFrom + ',' + p.artTo + ')"></div>' +
            '<div class="ob-pcard-speedlines"></div>' +
            '<div class="ob-pcard-skeleton"></div>' +
            '<img class="ob-pcard-photo' + (photoSrc ? ' loaded' : '') + '" ' +
              'src="' + photoSrc + '" alt="' + esc(p.name) + '" loading="lazy" ' +
              'onload="onCardPhotoLoad(this)" onerror="onCardPhotoError(this)">' +
            '<div class="ob-pcard-vignette"></div>' +
            '<div class="ob-pcard-flag">' + p.flag + '</div>' +
            '<div class="ob-pcard-num">' + p.jerseyNum + '</div>' +
          '</div>' +
          '<div class="ob-pcard-info">' +
            '<div class="ob-pcard-name">' + esc(p.name) + '</div>' +
            '<div class="ob-pcard-pos">' + esc(p.posIcon) + ' ' + esc(p.position) + '</div>' +
            '<div class="ob-pcard-nat">' + p.flag + ' ' + esc(p.nationality) + '</div>' +
          '</div>' +
        '</div>'
      );
    }).join('');
    _state.carouselOffset = 0;
    updateCarouselArrows();
  }

  function getCarouselVisible() {
    var vp = $('obCarouselViewport');
    if (!vp) return 3;
    return Math.max(1, Math.floor((vp.offsetWidth) / (CARD_W + CARD_GAP)));
  }

  function maxOffset() {
    return Math.max(0, PLAYERS.length - getCarouselVisible());
  }

  function updateCarouselTransform() {
    var track = $('obCarouselTrack');
    if (!track) return;
    var shift = _state.carouselOffset * (CARD_W + CARD_GAP);
    track.style.transform = 'translateX(-' + shift + 'px)';
    updateCarouselArrows();
  }

  function updateCarouselArrows() {
    var prev = $('obArrowPrev'), next = $('obArrowNext');
    if (prev) prev.disabled = _state.carouselOffset <= 0;
    if (next) next.disabled = _state.carouselOffset >= maxOffset();
  }

  window.obCarouselNav = function (dir) {
    _state.carouselOffset = Math.max(0, Math.min(maxOffset(), _state.carouselOffset + dir));
    updateCarouselTransform();
  };

  /* Select a player */
  window.obSelectPlayer = function (id) {
    var p = PLAYERS.filter(function (x) { return x.id === id; })[0];
    if (!p) return;
    _state.player = p;

    // update card styles
    document.querySelectorAll('.ob-player-card').forEach(function (el) {
      el.classList.toggle('active', el.dataset.id === id);
    });

    // show / populate detail panel
    showPlayerDetail(p);

    // update footer preview
    var preview = $('obPlayerPreview');
    if (preview) {
      preview.innerHTML =
        '<span class="ob-pfp-flag">' + p.flag + '</span>' +
        '<span>Selected: <span class="ob-pfp-name">' + esc(p.name) + '</span></span>';
      preview.style.display = 'flex';
    }

    // enable finish button
    var btn = $('obFinishBtn');
    if (btn) btn.disabled = false;

    // scroll carousel so selected card is visible
    var idx = PLAYERS.indexOf(p);
    var vis = getCarouselVisible();
    if (idx < _state.carouselOffset) {
      _state.carouselOffset = idx;
    } else if (idx >= _state.carouselOffset + vis) {
      _state.carouselOffset = idx - vis + 1;
    }
    updateCarouselTransform();
  };

  /* Build the detail panel */
  function showPlayerDetail(p) {
    var detail = $('obPlayerDetail');
    if (!detail) return;

    // Set accent on panel root so drop-shadow filter can inherit it
    detail.style.setProperty('--player-accent', p.accentColor || '#00e676');

    // populate art area
    var art = $('obDetailArt');
    if (art) {
      art.style.setProperty('--art-gradient',
        'linear-gradient(145deg,' + p.artFrom + ',' + p.artTo + ')');
      art.style.setProperty('--player-accent', p.accentColor || '#00e676');
      var artBg = art.querySelector('.ob-art-bg');
      if (artBg) artBg.style.background = 'linear-gradient(145deg,' + p.artFrom + ',' + p.artTo + ')';

      // Show large player photo
      var photoImg = $('obDetailPhotoImg');
      if (photoImg) {
        photoImg.classList.remove('loaded');
        var cachedUrl = _photoCache[p.id] || '';
        photoImg.src = cachedUrl;
        photoImg.style.display = cachedUrl ? '' : 'none';
      }

      var flagEl = art.querySelector('.ob-art-flag-hero');
      if (flagEl) flagEl.textContent = p.flag;

      var numEl = art.querySelector('.ob-art-jersey-num');
      if (numEl) numEl.textContent = p.jerseyNum;

      // restart particles
      spawnParticles(p);
    }

    // populate info
    var info = $('obDetailInfo');
    if (info) {
      info.innerHTML =
        '<div class="ob-detail-name">' + esc(p.name) + '</div>' +
        '<div class="ob-detail-meta">' +
          '<span class="ob-detail-pos-badge">' + esc(p.posIcon) + ' ' + esc(p.position) + '</span>' +
          '<span class="ob-detail-nat">' + p.flag + ' ' + esc(p.nationality) + '</span>' +
          '<span class="ob-detail-club">🏟️ ' + esc(p.club) + '</span>' +
        '</div>' +

        '<div class="ob-stat-row">' +
          statChip(p.stats.goals, 'Goals') +
          statChip(p.stats.assists, 'Assists') +
          statChip(p.stats.caps, 'Caps') +
          statChip(p.stats.trophies, 'Trophies') +
        '</div>' +

        '<div>' +
          '<div class="ob-section-title">🏆 Career Trophies</div>' +
          '<div class="ob-trophy-list">' +
            p.trophies.map(function (t) {
              return '<div class="ob-trophy-item">🥇 ' + esc(t) + '</div>';
            }).join('') +
          '</div>' +
        '</div>' +

        '<div>' +
          '<div class="ob-section-title">🌟 Awards & Honours</div>' +
          '<div class="ob-award-list">' +
            p.awards.map(function (a) {
              return '<div class="ob-award-item">⭐ ' + esc(a) + '</div>';
            }).join('') +
          '</div>' +
        '</div>' +

        '<div>' +
          '<div class="ob-section-title">💎 Individual Milestones</div>' +
          '<div class="ob-trophy-list">' +
            p.honors.map(function (h) {
              return '<div class="ob-honor-item">📌 ' + esc(h) + '</div>';
            }).join('') +
          '</div>' +
        '</div>';
    }

    // open panel
    detail.classList.add('open');
  }

  function statChip(val, label) {
    return (
      '<div class="ob-stat-chip">' +
        '<div class="ob-stat-val">' + val + '</div>' +
        '<div class="ob-stat-label">' + label + '</div>' +
      '</div>'
    );
  }

  /* ----------------------------------------------------------
     PARTICLE SYSTEM (player art area)
     ---------------------------------------------------------- */
  function spawnParticles(p) {
    var container = $('obArtParticles');
    if (!container) return;
    container.innerHTML = '';
    var color = p.accentColor || '#00e676';
    for (var i = 0; i < 18; i++) {
      var dot = document.createElement('div');
      dot.className = 'ob-particle';
      var size = 3 + Math.random() * 5;
      var left = 10 + Math.random() * 80;
      var bottom = 5 + Math.random() * 30;
      var delay = Math.random() * 4;
      var duration = 2.5 + Math.random() * 3;
      var drift = (Math.random() - .5) * 60;
      dot.style.cssText = (
        'width:' + size + 'px;height:' + size + 'px;' +
        'left:' + left + '%;bottom:' + bottom + 'px;' +
        'background:' + color + ';opacity:' + (0.3 + Math.random() * 0.5) + ';' +
        'animation-delay:' + delay + 's;animation-duration:' + duration + 's;' +
        '--px-drift:' + drift + 'px;'
      );
      container.appendChild(dot);
    }
  }

  /* ----------------------------------------------------------
     BACKGROUND PARTICLE CANVAS (ambient)
     ---------------------------------------------------------- */
  var _raf = null;
  var _dots = [];

  function startParticleCanvas() {
    var canvas = $('obParticleCanvas');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
    _dots = [];
    for (var i = 0; i < 60; i++) {
      _dots.push({
        x: Math.random() * canvas.width,
        y: Math.random() * canvas.height,
        r: 0.5 + Math.random() * 1.5,
        vx: (Math.random() - .5) * 0.3,
        vy: -0.2 - Math.random() * 0.4,
        a: 0.1 + Math.random() * 0.4
      });
    }
    function frame() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      for (var j = 0; j < _dots.length; j++) {
        var d = _dots[j];
        d.x += d.vx; d.y += d.vy;
        if (d.y < -4) { d.y = canvas.height + 4; d.x = Math.random() * canvas.width; }
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,230,118,' + d.a + ')';
        ctx.fill();
      }
      _raf = requestAnimationFrame(frame);
    }
    frame();
  }

  function stopParticleCanvas() {
    if (_raf) { cancelAnimationFrame(_raf); _raf = null; }
  }

  /* Resize canvas when window resizes */
  window.addEventListener('resize', function () {
    var canvas = $('obParticleCanvas');
    if (!canvas || !document.getElementById('onboardingScreen').classList.contains('open')) return;
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  });

  /* ----------------------------------------------------------
     COMPLETE ONBOARDING
     ---------------------------------------------------------- */
  window.obComplete = function () {
    if (!_state.country || !_state.player) {
      if (typeof toast === 'function') toast('Please select both a country and a player.', 'warn');
      return;
    }
    var uid = (typeof Auth !== 'undefined' && Auth.currentUserId) ? Auth.currentUserId() : null;
    if (!uid) { hide(); return; }

    // Save to user profile in the main data store
    if (typeof db !== 'undefined' && db.users) {
      var user = null;
      for (var i = 0; i < db.users.length; i++) {
        if (db.users[i].id === uid) { user = db.users[i]; break; }
      }
      if (user) {
        user.favoriteCountry = { name: _state.country.name, code: _state.country.code, flag: _state.country.flag };
        user.favoritePlayer = { id: _state.player.id, name: _state.player.name, nationality: _state.player.nationality, flag: _state.player.flag };
        if (typeof save === 'function') save();
      }
    }

    markComplete(uid);
    stopParticleCanvas();

    if (typeof toast === 'function') {
      toast('Welcome to FootballIQ, ' + esc(_state.player.flag) + ' ' + esc(_state.country.flag) + '!', 'success');
    }
    hide();
  };

  /* ----------------------------------------------------------
     PARALLAX + 3D CARD TILT
     ---------------------------------------------------------- */
  document.addEventListener('mousemove', function (e) {
    var screen = $('onboardingScreen');
    if (!screen || !screen.classList.contains('open')) return;
    screen.style.setProperty('--mx', e.clientX / window.innerWidth - 0.5);
    screen.style.setProperty('--my', e.clientY / window.innerHeight - 0.5);
    var card = e.target && e.target.closest
      ? e.target.closest('.ob-country-card,.ob-player-card')
      : null;
    if (card) {
      var rect = card.getBoundingClientRect();
      card.style.setProperty('--card-rx', (((e.clientX - rect.left) / rect.width - 0.5) * 18) + 'deg');
      card.style.setProperty('--card-ry', (((e.clientY - rect.top) / rect.height - 0.5) * -12) + 'deg');
    }
  });
  document.addEventListener('mouseout', function (e) {
    var el = e.target;
    if (el && el.classList &&
        (el.classList.contains('ob-country-card') || el.classList.contains('ob-player-card'))) {
      el.style.setProperty('--card-rx', '0deg');
      el.style.setProperty('--card-ry', '0deg');
    }
  });

  /* ----------------------------------------------------------
     PUBLIC API
     ---------------------------------------------------------- */
  window.Onboarding = {
    needsOnboarding: needsOnboarding,
    show: show,
    hide: hide
  };

  /* ----------------------------------------------------------
     AUTO-CHECK ON LOAD
     Handles case where user is already logged in (page refresh)
     ---------------------------------------------------------- */
  function autoCheck() {
    if (typeof Auth === 'undefined') return;
    var uid = Auth.currentUserId ? Auth.currentUserId() : null;
    if (uid && needsOnboarding(uid)) {
      show();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', autoCheck);
  } else {
    autoCheck();
  }
})();
