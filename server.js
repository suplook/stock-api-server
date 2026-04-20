const express = require('express');
const cors = require('cors');
const axios = require('axios');
const cheerio = require('cheerio');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static('public'));

const PORT = 3100;

// 用户代理
const USER_AGENT = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

// ==================== 新浪财经实时行情 ====================
// 接口格式: http://hq.sinajs.cn/list=sh600519,sz000001
app.get('/api/realtime', async (req, res) => {
    try {
        const { codes } = req.query;
        if (!codes) {
            return res.status(400).json({ error: '请提供股票代码' });
        }

        // 格式化代码（添加市场前缀）
        const formattedCodes = codes.split(',').map(code => {
            code = code.trim();
            if (code.startsWith('6')) return `sh${code}`;
            if (code.startsWith('0') || code.startsWith('3')) return `sz${code}`;
            return code;
        }).join(',');

        const response = await axios.get(`https://hq.sinajs.cn/list=${formattedCodes}`, {
            headers: {
                'Referer': 'https://finance.sina.com.cn',
                'User-Agent': USER_AGENT
            },
            responseType: 'arraybuffer'
        });

        // 解析GBK编码
        const iconv = require('iconv-lite');
        const data = iconv.decode(response.data, 'GBK');
        
        // 解析数据
        const stocks = [];
        const lines = data.split('\n').filter(line => line.trim());
        
        lines.forEach(line => {
            const match = line.match(/var hq_str_(\w+)="(.*)"/);
            if (match && match[2]) {
                const code = match[1];
                const parts = match[2].split(',');
                
                if (parts.length >= 33) {
                    const stock = {
                        code: code.replace(/^(sh|sz)/, ''),
                        name: parts[0],
                        open: parseFloat(parts[1]) || 0,
                        prevClose: parseFloat(parts[2]) || 0,
                        price: parseFloat(parts[3]) || 0,
                        high: parseFloat(parts[4]) || 0,
                        low: parseFloat(parts[5]) || 0,
                        bid: parseFloat(parts[6]) || 0,
                        ask: parseFloat(parts[7]) || 0,
                        volume: parseInt(parts[8]) || 0,
                        turnover: parseFloat(parts[9]) || 0,
                        date: parts[30],
                        time: parts[31],
                        change: 0,
                        changePercent: 0
                    };
                    
                    if (stock.prevClose > 0) {
                        stock.change = stock.price - stock.prevClose;
                        stock.changePercent = (stock.change / stock.prevClose * 100).toFixed(2);
                    }
                    
                    stocks.push(stock);
                }
            }
        });

        res.json({ success: true, data: stocks, timestamp: Date.now() });
    } catch (error) {
        console.error('获取实时行情失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 东方财富行情数据 ====================
app.get('/api/eastmoney/quote', async (req, res) => {
    try {
        const { code } = req.query;
        if (!code) {
            return res.status(400).json({ error: '请提供股票代码' });
        }

        // 格式化市场代码
        let secid = code.startsWith('6') ? `1.${code}` : `0.${code}`;

        const response = await axios.get(`https://push2.eastmoney.com/api/qt/stock/get`, {
            params: {
                secid: secid,
                fields: 'f43,f44,f45,f46,f47,f48,f49,f50,f51,f52,f55,f57,f58,f60,f170,f171',
                ut: 'fa5fd1943c734389f71d5d8b9244a1b1'
            }
        });

        const data = response.data?.data;
        if (data) {
            const result = {
                code: code,
                price: (data.f43 || 0) / 100,
                change: (data.f169 || 0) / 100,
                changePercent: (data.f170 || 0) / 100,
                volume: data.f46 || 0,
                turnover: data.f47 || 0,
                high: (data.f44 || 0) / 100,
                low: (data.f45 || 0) / 100,
                open: (data.f48 || 0) / 100,
                prevClose: (data.f60 || 0) / 100,
                pe: data.f162 || 0,
                pb: data(f167 || 0) / 100,
                totalValue: data(f116 || 0),
                circValue: data(f117 || 0)
            };
            res.json({ success: true, data: result });
        } else {
            res.json({ success: false, error: '未获取到数据' });
        }
    } catch (error) {
        console.error('东方财富接口错误:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 东方财富K线数据 ====================
app.get('/api/eastmoney/kline', async (req, res) => {
    try {
        const { code, days = 60 } = req.query;
        if (!code) {
            return res.status(400).json({ error: '请提供股票代码' });
        }

        let secid = code.startsWith('6') ? `1.${code}` : `0.${code}`;

        const response = await axios.get('https://push2his.eastmoney.com/api/qt/stock/kline/get', {
            params: {
                secid: secid,
                fields1: 'f1,f2,f3,f4,f5,f6',
                fields2: 'f51,f52,f53,f54,f55,f56,f57',
                klt: 101, // 日K
                fqt: 1,   // 前复权
                end: '20500101',
                lmt: days
            }
        });

        const klines = response.data?.data?.klines || [];
        const data = klines.map(line => {
            const parts = line.split(',');
            return {
                date: parts[0],
                open: parseFloat(parts[1]),
                close: parseFloat(parts[2]),
                high: parseFloat(parts[3]),
                low: parseFloat(parts[4]),
                volume: parseInt(parts[5]),
                turnover: parseFloat(parts[6])
            };
        });

        res.json({ success: true, data, timestamp: Date.now() });
    } catch (error) {
        console.error('获取K线失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 东方财富资金流向 ====================
app.get('/api/eastmoney/moneyflow', async (req, res) => {
    try {
        const { code } = req.query;
        if (!code) {
            return res.status(400).json({ error: '请提供股票代码' });
        }

        let secid = code.startsWith('6') ? `1.${code}` : `0.${code}`;

        const response = await axios.get('https://push2.eastmoney.com/api/qt/stock/fflow/kline/get', {
            params: {
                secid: secid,
                fields1: 'f1,f2,f3,f7',
                fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61,f62,f63',
                klt: 101,
                lmt: 5
            }
        });

        const flows = response.data?.data?.klines || [];
        const data = flows.map(line => {
            const parts = line.split(',');
            return {
                date: parts[0],
                mainNetInflow: parseFloat(parts[1]),
                retailNetInflow: parseFloat(parts[2]),
                superLargeNetInflow: parseFloat(parts[3]),
                largeNetInflow: parseFloat(parts[4]),
                mediumNetInflow: parseFloat(parts[5]),
                smallNetInflow: parseFloat(parts[6]),
                mainNetInflowPercent: parseFloat(parts[7])
            };
        });

        res.json({ success: true, data });
    } catch (error) {
        console.error('获取资金流向失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 大盘指数 ====================
app.get('/api/index', async (req, res) => {
    try {
        const codes = 'sh000001,sz399001,sz399006,sh000300,sh000016,sh000688';
        
        const response = await axios.get(`https://hq.sinajs.cn/list=${codes}`, {
            headers: {
                'Referer': 'https://finance.sina.com.cn',
                'User-Agent': USER_AGENT
            },
            responseType: 'arraybuffer'
        });

        const iconv = require('iconv-lite');
        const data = iconv.decode(response.data, 'GBK');
        
        const indices = [];
        const lines = data.split('\n').filter(line => line.trim());
        
        lines.forEach(line => {
            const match = line.match(/var hq_str_(\w+)="(.*)"/);
            if (match && match[2]) {
                const code = match[1];
                const parts = match[2].split(',');
                
                const indexNames = {
                    'sh000001': '上证指数',
                    'sz399001': '深证成指',
                    'sz399006': '创业板指',
                    'sh000300': '沪深300',
                    'sh000016': '上证50',
                    'sh000688': '科创50'
                };
                
                if (parts.length >= 33) {
                    const value = parseFloat(parts[3]) || 0;
                    const prevClose = parseFloat(parts[2]) || 0;
                    const change = prevClose > 0 ? value - prevClose : 0;
                    
                    indices.push({
                        code: code.replace(/^(sh|sz)/, ''),
                        name: indexNames[code] || parts[0],
                        value: value,
                        change: change,
                        changePercent: prevClose > 0 ? (change / prevClose * 100).toFixed(2) : 0,
                        volume: parseInt(parts[8]) || 0,
                        turnover: parseFloat(parts[9]) || 0
                    });
                }
            }
        });

        res.json({ success: true, data: indices, timestamp: Date.now() });
    } catch (error) {
        console.error('获取大盘指数失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 板块行情 ====================
app.get('/api/eastmoney/sector', async (req, res) => {
    try {
        const response = await axios.get('https://push2.eastmoney.com/api/qt/clist/get', {
            params: {
                pn: 1,
                pz: 20,
                fs: 'm:90+t:2',
                fields: 'f1,f2,f3,f4,f5,f6,f7,f12,f14',
                fid: 'f3',
                po: 1
            }
        });

        const data = response.data?.data?.diff || [];
        const sectors = data.map(item => ({
            name: item.f14,
            code: item.f12,
            price: item.f2 / 100,
            changePercent: item.f3,
            volume: item.f5,
            turnover: item.f6
        }));

        res.json({ success: true, data: sectors });
    } catch (error) {
        console.error('获取板块行情失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 涨停板监控 ====================
app.get('/api/eastmoney/ztrank', async (req, res) => {
    try {
        const response = await axios.get('https://push2.eastmoney.com/api/qt/clist/get', {
            params: {
                fs: 'b:MK0021,b:MK0022,b:MK0023,b:MK0024',
                pn: 1,
                pz: 50,
                po: 1,
                np: 1,
                fltt: 2,
                invt: 2,
                fid: 'f3',
                fields: 'f12,f14,f2,f3,f4,f5,f6,f7,f15,f16,f17,f18,f10,f20,f21,f9'
            }
        });

        const data = response.data?.data?.diff || [];
        const stocks = data.map(item => ({
            code: item.f12,
            name: item.f14,
            price: item.f2 / 100,
            changePercent: item.f3.toFixed(2),
            change: (item.f2 - item.f17) / 100,
            volume: item.f5,
            turnover: item.f6,
            high: item.f15 / 100,
            low: item.f16 / 100,
            open: item.f17 / 100,
            prevClose: item.f18 / 100,
            pe: item.f9,
            amplitude: item.f7 ? item.f7.toFixed(2) : 0,
            limitUp: true
        }));

        res.json({ success: true, data: stocks, count: stocks.length });
    } catch (error) {
        console.error('获取涨停板失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// ==================== 龙虎榜 ====================
app.get('/api/eastmoney/lhb', async (req, res) => {
    try {
        const today = new Date();
        const dateStr = `${today.getFullYear()}-${String(today.getMonth()+1).padStart(2,'0')}-${String(today.getDate()).padStart(2,'0')}`;
        
        const response = await axios.get('https://datacenter-web.eastmoney.com/api/data/v1/get', {
            params: {
                reportName: 'RPT_LHB_LHBSUMMARY',
                columns: 'ALL',
                filter: `(TRADE_DATE='${dateStr}')`,
                pageNumber: 1,
                pageSize: 30,
                sortTypes: -1,
                sortColumns: 'NET_AMT'
            }
        });

        const data = response.data?.result?.data || [];
        const result = data.map(item => ({
            code: item.SECUCODE,
            name: item.SECURITY_NAME_ABBR,
            close: item.NEW_PRICE,
            changePercent: item.CHANGE_RATE,
            netAmount: item.NET_AMT,
            buyAmount: item.BUY_AMT,
            sellAmount: item.SELL_AMT,
            reason: item.REASON
        }));

        res.json({ success: true, data: result, date: dateStr });
    } catch (error) {
        console.error('获取龙虎榜失败:', error.message);
        res.status(500).json({ success: false, error: error.message });
    }
});

// 健康检查
app.get('/health', (req, res) => {
    res.json({ status: 'ok', timestamp: Date.now() });
});

app.listen(PORT, () => {
    console.log(`\n🚀 股票数据服务器已启动`);
    console.log(`📍 地址: http://localhost:${PORT}`);
    console.log(`\n可用接口:`);
    console.log(`  GET /api/realtime?codes=000001,600519  - 新浪实时行情`);
    console.log(`  GET /api/index                        - 大盘指数`);
    console.log(`  GET /api/eastmoney/kline?code=000001  - K线数据`);
    console.log(`  GET /api/eastmoney/moneyflow?code=000001 - 资金流向`);
    console.log(`  GET /api/eastmoney/ztrank             - 涨停板监控`);
    console.log(`  GET /api/eastmoney/sector             - 板块行情`);
    console.log(`  GET /api/eastmoney/lhb                - 龙虎榜`);
});

// 根路径提供桌面版HTML
const fs = require('fs');
const path = require('path');
app.get('/', (req, res) => {
    const htmlPath = '/Users/xielu/Desktop/QCLAW/财神爷专用/StocKing桌面版.html';
    if (fs.existsSync(htmlPath)) {
        res.sendFile(htmlPath);
    } else {
        res.status(404).send('桌面版HTML未找到');
    }
});
