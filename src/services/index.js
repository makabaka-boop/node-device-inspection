/** 组装数据访问层与服务层 */
const deviceRepo = require('../repositories/deviceRepo');
const checklistRepo = require('../repositories/checklistRepo');
const roundRepo = require('../repositories/roundRepo');
const resultRepo = require('../repositories/resultRepo');
const reviewRepo = require('../repositories/reviewRepo');
const rectificationRepo = require('../repositories/rectificationRepo');
const alertRepo = require('../repositories/alertRepo');
const deviceService = require('./deviceService');
const checklistService = require('./checklistService');
const roundService = require('./roundService');
const rectificationService = require('./rectificationService');
const alertService = require('./alertService');
const statsService = require('./statsService');

module.exports = function buildServices(db) {
  const repos = {
    db,
    deviceRepo: deviceRepo(db),
    checklistRepo: checklistRepo(db),
    roundRepo: roundRepo(db),
    resultRepo: resultRepo(db),
    reviewRepo: reviewRepo(db),
    rectificationRepo: rectificationRepo(db),
    alertRepo: alertRepo(db),
  };
  // 为存量轮次与整改记录回填提醒项（幂等）
  repos.alertRepo.backfill();
  return {
    devices: deviceService(repos),
    checklists: checklistService(repos),
    rounds: roundService(repos),
    rectifications: rectificationService(repos),
    alerts: alertService(repos),
    stats: statsService(repos),
  };
};
