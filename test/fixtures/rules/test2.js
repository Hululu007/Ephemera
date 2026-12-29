var rule = {
    title: '测试站嗅探',
    模板: 'mxpro',
    host: 'http://127.0.0.1:18081',
    url: '/vodshow/fyclass--------fypage---.html',
    searchUrl: '/vodsearch/**----------fypage---.html',
    class_parse: '.navbar-items li:gt(2):lt(8);a&&Text;a&&href;/(\\d+).html',
    play_parse: true,
    lazy: '',
}
