'use strict';

const reviewRepo = require('../repos/reviewRepo');
const resultRepo = require('../repos/resultRepo');
const { badRequest, notFound } = require('../errors');
const v = require('../validators');

module.exports = {
  /**
   * 提交异常复核记录。仅允许对 fault 或 attention 结果复核。
   * need_rectification 标记该复核结论是否需要后续整改跟踪。
   */
  submitReview(body) {
    const resultId = v.requirePositiveInt(body.result_id, 'result_id');
    const reviewer = v.requireNonEmptyString(body.reviewer, 'reviewer');
    const conclusion = v.requireNonEmptyString(body.conclusion, 'conclusion');

    const result = resultRepo.findById(resultId);
    if (!result) throw notFound(`执行结果不存在：${resultId}`);
    if (result.result !== 'fault' && result.result !== 'attention') {
      throw badRequest('仅允许对 fault 或 attention 结果提交异常复核');
    }

    let reviewedAt;
    if (body.reviewed_at !== undefined) {
      v.requireTimestamp(body.reviewed_at, 'reviewed_at');
      reviewedAt = body.reviewed_at;
    }

    return reviewRepo.create({
      result_id: resultId,
      reviewer,
      conclusion,
      handle_note: body.handle_note,
      need_rectification: v.parseBool(body.need_rectification, false),
      reviewed_at: reviewedAt,
    });
  },
};
