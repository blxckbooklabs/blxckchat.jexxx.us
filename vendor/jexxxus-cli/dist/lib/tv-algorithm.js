/**
 * Port of tv.jexxx.us/src/lib/algorithm.ts's DevotionRank v2 + heavyRankerShuffle.
 * Ranking signals (views, likes, saves, shares, rankingScore, trendingScore) are
 * fetched live from JEXXXUS | API (`GET /api/v1/tv/videos`) so BLXCKCHAT,
 * BLXCKCHAT Mini, and JEXXXUS | CLI stay algorithmically synced with tv.jexxx.us.
 */
function getDaysSinceUpload(dateString) {
    if (!dateString || dateString === "Just now")
        return 0;
    const d = new Date(dateString);
    if (Number.isNaN(d.getTime()))
        return 100;
    return Math.max(0, (Date.now() - d.getTime()) / (1000 * 3600 * 24));
}
export function calculateDevotionScore(video) {
    const views = video.views ?? 0;
    const likes = video.interactions?.likes ?? 0;
    const saves = video.interactions?.saves ?? 0;
    const shares = video.interactions?.shares ?? 0;
    const viewWeight = 1;
    const likeWeight = 10;
    const shareWeight = 25;
    const saveWeight = 100;
    const computed = views * viewWeight + likes * likeWeight + shares * shareWeight + saves * saveWeight;
    let baseScore = typeof video.rankingScore === "number" && video.rankingScore > computed
        ? video.rankingScore
        : computed;
    const daysOld = getDaysSinceUpload(video.uploadDate);
    if (daysOld <= 7) {
        const key = video.id ?? video.slug;
        const hash = key.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0);
        const multiplier = (hash % 8) + 1;
        baseScore += 300_000 * multiplier;
    }
    else if (daysOld <= 14) {
        baseScore += 200_000;
    }
    return baseScore;
}
/**
 * Mixes high-authority (DevotionScore) videos with randomized discovery —
 * a fresh, varied order every call, instead of always surfacing whatever
 * happens to sort first/alphabetically in the source catalog.
 */
export function heavyRankerShuffle(videos) {
    if (videos.length === 0)
        return [];
    const weighted = videos.map((video) => {
        const baseScore = calculateDevotionScore(video);
        const rankWeight = Math.log10(Math.max(baseScore, 100));
        const daysOld = getDaysSinceUpload(video.uploadDate);
        const recencyBonus = daysOld <= 7 ? 2.5 : daysOld <= 14 ? 1.0 : 0;
        const stochasticFactor = Math.random() * 25;
        return { video, score: rankWeight + recencyBonus + stochasticFactor };
    });
    return weighted.sort((a, b) => b.score - a.score).map((w) => w.video);
}
/** Recommendation slice for tv_query action=list with no search query. */
export function recommendTvVideos(videos, limit) {
    return heavyRankerShuffle(videos).slice(0, limit);
}
//# sourceMappingURL=tv-algorithm.js.map