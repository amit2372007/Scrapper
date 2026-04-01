require('dotenv').config();
const puppeteer = require('puppeteer-extra');
const StealthPlugin = require('puppeteer-extra-plugin-stealth');
const axios = require('axios');

puppeteer.use(StealthPlugin());

// Add the match IDs you want to track here
const matchIDs = [
35429332 , 35429267 , 35432373 , 35432373 , 35424336 , 35364436 , 35423818 , 35429368 , 35429396
];

async function startScraping() {
    try {
        console.log('Attempting to launch the scraper browser...');
        
        const browser = await puppeteer.launch({ 
            headless: false, // Change to true later if you want it to run invisibly in the background
            executablePath: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 
            args: [
                '--no-sandbox', 
                '--disable-setuid-sandbox',
                '--disable-dev-shm-usage',
                '--disable-gpu',
                '--window-size=1280,800',
                '--no-proxy-server', 
                '--proxy-server="direct://"', 
                '--proxy-bypass-list=*'
            ]
        });

        console.log('Browser launched successfully!');

        // Launch a separate tracking tab for EVERY match in the array
        for (const id of matchIDs) {
            // We DO NOT 'await' this function call, so they all start in parallel!
            monitorMatch(browser, id);
        }

    } catch (launchError) {
        console.error('🔥 CRITICAL SCRAPER ERROR: Puppeteer failed to launch.');
        console.error('Error Details:', launchError);
    }
}

async function monitorMatch(browser, matchID) {
    const matchUrl = `https://fairplaypro.com/event/detail/${matchID}`;
    const page = await browser.newPage();
    
    await page.setUserAgent('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36');
    
    let retries = 3;
    while (retries > 0) {
        try {
            await page.goto(matchUrl, { 
                waitUntil: 'domcontentloaded', 
                timeout: 45000 
            });

            if (page.url() !== 'about:blank') {
                break; 
            }
            console.log(`[Match ${matchID}] ⚠️ Stuck on about:blank. Retrying...`);
        } catch (navErr) {
            console.log(`[Match ${matchID}] ⚠️ Navigation timeout. Retrying...`);
        }
        retries--;
    }

    if (page.url() === 'about:blank') {
        console.error(`[Match ${matchID}] ❌ Failed to bypass security. Closing tab.`);
        await page.close();
        return;
    }

    console.log(`[Match ${matchID}] Page loaded completely. Starting live tracking...`);

    async function scrapeLoop() {
        if (page.isClosed()) {
            console.log(`[Match ${matchID}] ❌ Tab is closed. Stopping loop.`);
            return; 
        }

        try {
            const matchData = await page.evaluate(() => {
                const rows = document.querySelectorAll('.bet-table-row.item-odds');
                // We need at least 2 rows (Home and Away) to proceed
                if (rows.length < 2) return null; 

                const extractTeamData = (row) => {
                    const nameEl = row.querySelector('.match-name');
                    const centerCol = row.querySelector('.col-md-4.col-12');
                    
                    let back = "0.00", lay = "0.00";
                    
                    if (centerCol) {
                        const backEl = centerCol.querySelector('.back .odd-button__price');
                        const layEl = centerCol.querySelector('.lay .odd-button__price');
                        
                        if (backEl) back = backEl.innerText.trim();
                        if (layEl) lay = layEl.innerText.trim();
                    }
                    
                    return {
                        name: nameEl ? nameEl.innerText.trim() : 'Unknown',
                        back: back,
                        lay: lay
                    };
                };

                // Extract Home and Away
                const oddsData = {
                    homeTeam: extractTeamData(rows[0]),
                    awayTeam: extractTeamData(rows[1])
                };

                // 2. 🛡️ BUG FIX: Verify the 3rd row is ACTUALLY "The Draw"
                if (rows.length >= 3) {
                    const thirdRowData = extractTeamData(rows[2]);
                    
                    // Only attach it if the string contains the word "Draw" (case-insensitive)
                    if (thirdRowData.name.toLowerCase().includes('draw')) {
                        oddsData.drawTeam = thirdRowData;
                    }
                }

                return oddsData;
            });

            if (matchData) {
                const payload = {
                    providerId: matchID.toString(),
                    odds: matchData
                };
                
                // Enhanced Console Log
                console.log(`\n[Match ${matchID} @ ${new Date().toLocaleTimeString()}]`);
                console.log(`🏠 Home: ${matchData.homeTeam.name.padEnd(20)} | Back: ${matchData.homeTeam.back} | Lay: ${matchData.homeTeam.lay}`);
                console.log(`✈️ Away: ${matchData.awayTeam.name.padEnd(20)} | Back: ${matchData.awayTeam.back} | Lay: ${matchData.awayTeam.lay}`);
                
                // Only log the Draw if it was scraped
                if (matchData.drawTeam) {
                    console.log(`🤝 Draw: ${matchData.drawTeam.name.padEnd(20)} | Back: ${matchData.drawTeam.back} | Lay: ${matchData.drawTeam.lay}`);
                }

                try {
                    await axios.post('http://www.wicketadda.in/api/webhook/odds', payload, {
                        headers: {
                            'x-api-key': process.env.SECRET_API_KEY 
                        }
                    });
                } catch (err) {
                    console.error(`[Match ${matchID}] ⚠️ Webhook failed: ${err.response ? err.response.status : err.message}`);
                }
            }
        } catch (err) {
            if (!err.message.includes('detached Frame') && !err.message.includes('Execution context was destroyed')) {
                console.error(`[Match ${matchID}] Scraper Error:`, err.message);
            }
        }

        // Randomize the delay between 1.5s and 3s
        const randomDelay = Math.floor(Math.random() * (3000 - 1500 + 1)) + 1500;
        setTimeout(scrapeLoop, randomDelay);
    }

    // 🚨 FIXED: This actually kicks off the loop!
    scrapeLoop();
}

startScraping();