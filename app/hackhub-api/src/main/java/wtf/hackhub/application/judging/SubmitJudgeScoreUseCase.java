package wtf.hackhub.application.judging;

import org.springframework.security.access.AccessDeniedException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.application.idea.NominationApprovalDirectory;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.JudgeScore;
import wtf.hackhub.domain.VotingCriteria;
import wtf.hackhub.infrastructure.persistence.IdeaMutationLock;
import wtf.hackhub.infrastructure.persistence.hackathon.HackathonRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;
import wtf.hackhub.infrastructure.persistence.idea.VotingCriteriaRepository;
import wtf.hackhub.infrastructure.persistence.judging.HackathonJudgeRepository;
import wtf.hackhub.infrastructure.persistence.judging.JudgeScoreRepository;

import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

/**
 * 校验活动内委员会评分资格，并保存或撤回每条提名的逐指标明细。
 */
@Service
public class SubmitJudgeScoreUseCase {
	private final IdeaMutationLock mutationLock;
	private final DigitalPioneerShortlist shortlist;
	private final NominationApprovalDirectory approvalDirectory;

	private final JudgeScoreRepository scoreRepository;
	private final HackathonJudgeRepository judgeRepository;
	private final HackathonRepository hackathonRepository;
	private final IdeaRepository ideaRepository;
	private final VotingCriteriaRepository criteriaRepository;

	public SubmitJudgeScoreUseCase(JudgeScoreRepository scoreRepository, HackathonJudgeRepository judgeRepository,
			IdeaRepository ideaRepository, VotingCriteriaRepository criteriaRepository, IdeaMutationLock mutationLock,
			NominationApprovalDirectory approvalDirectory, HackathonRepository hackathonRepository, DigitalPioneerShortlist shortlist) {
		this.shortlist = shortlist;
		this.approvalDirectory = approvalDirectory;
		this.scoreRepository = scoreRepository;
		this.judgeRepository = judgeRepository;
		this.hackathonRepository = hackathonRepository;
		this.ideaRepository = ideaRepository;
		this.mutationLock = mutationLock;
		this.criteriaRepository = criteriaRepository;
	}

	private record Reviewer(boolean committeeMember, Optional<String> hodKey, boolean digitalPioneer) {
		boolean suspended() {
			return digitalPioneer && NominationApprovalDirectory.isBdScoringSuspended(hodKey);
		}

		boolean canScore() {
			return !suspended() && (committeeMember || hodKey.isPresent());
		}

		boolean excludedFrom(UUID userId, Idea idea) {
			return suspended() || (digitalPioneer && committeeMember && userId.equals(idea.getCreatedBy()));
		}
	}

	private Reviewer reviewer(UUID award, UUID userId) {
		boolean committee = judgeRepository.existsByHackathonIdAndUserId(award, userId);
		var hodKey = approvalDirectory.reviewerKey(userId);
		boolean bd = hackathonRepository.findDigitalPioneerCampaignId().filter(award::equals).isPresent();
		return new Reviewer(committee, hodKey, bd);
	}

	/** Apply the same BD exclusions to the legacy per-idea score endpoint without granting judge access. */
	public void checkBdScoringRestrictions(Idea idea, UUID userId) {
		if (reviewer(idea.getHackathonId(), userId).excludedFrom(userId, idea))
			throw new AccessDeniedException("You cannot score this Digital Pioneer nomination.");
	}

	/**
	 * 按活动评分规则判断提名是否开放评分。兼容使用通用指标的历史提名。
	 *
	 * @param idea 提名实体
	 * @param awardRubric 活动是否使用 Digital Pioneer 评分模板
	 * @return 可进入评分流程时为 true
	 */
	private static boolean isOpenForScoring(Idea idea, boolean awardRubric) {
		if (!awardRubric && idea.getApprovalStatus() == null)
			return true;
		return !idea.isSuperseded() && idea.getStatus() != Idea.Status.DRAFT;
	}

	/**
	 * 读取活动中已通过发布条件且可评分的提名。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 当前用户的账号 ID
	 * @return 当前账号有权打分的提名 ID，无权限时为空列表
	 */
	@Transactional(readOnly = true)
	public List<UUID> eligibleNominations(UUID hackathonId, UUID userId) {
		var reviewer = reviewer(hackathonId, userId);
		if (!reviewer.canScore()) return List.of();
		boolean bd = reviewer.digitalPioneer();
		var qualified = bd ? shortlist.qualifiedIds(hackathonId) : Set.<UUID>of();
		if (bd && qualified.isEmpty()) return List.of();
		boolean awardRubric = currentCriteria(hackathonId).stream().anyMatch(DigitalPioneerCriteria::official);
		return ideaRepository.findAllByHackathonId(hackathonId).stream().filter(Idea::isApprovalPublished)
				.filter(idea -> !bd || qualified.contains(idea.getId()) && !reviewer.excludedFrom(userId, idea))
				.filter(idea -> isOpenForScoring(idea, awardRubric)).map(Idea::getId).toList();
	}

	/**
	 * 检查评分权限和指标归属后保存一项委员会评分。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criterionId 评分指标 ID，只有活动未配置指标时可为空
	 * @param score 提交的指标分数
	 * @param comment 评委的可选评语
	 * @return 保存后的单项评分明细
	 */
	@Transactional
	public JudgeScore execute(UUID hackathonId, UUID ideaId, UUID judgeId, UUID criterionId, int score,
			String comment) {
		var currentCriteria = currentCriteria(hackathonId);
		requireScorableIdea(hackathonId, ideaId, judgeId, currentCriteria, true);
		if (currentCriteria.stream().anyMatch(DigitalPioneerCriteria::official) && (currentCriteria.size() != 3
				|| currentCriteria.stream().noneMatch(c -> c.getId().equals(criterionId))))
			throw new IllegalArgumentException("Use the three current award-category criteria");
		if (criterionId != null) {
			var criterion = criteriaRepository.findById(criterionId)
					.orElseThrow(() -> new IllegalArgumentException("Criterion not found"));
			if (!hackathonId.equals(criterion.getHackathonId()))
				throw new IllegalArgumentException("Criterion belongs to another award");
		} else if (!currentCriteria.isEmpty()) {
			throw new IllegalArgumentException("A scoring criterion is required");
		}
		return saveScore(hackathonId, ideaId, judgeId, criterionId, score, comment);
	}

	/**
	 * 按提名、评委和指标查找已有明细，并执行更新或插入。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criterionId 可为空的评分指标 ID
	 * @param score 提交的指标分数
	 * @param comment 评委的可选评语
	 * @return 持久化后的单项评分记录
	 */
	private JudgeScore saveScore(UUID hackathonId, UUID ideaId, UUID judgeId, UUID criterionId, int score,
			String comment) {
		return scoreRepository.findByIdeaIdAndJudgeIdAndCriterionId(ideaId, judgeId, criterionId).map(existing -> {
			existing.update(score, comment);
			return scoreRepository.save(existing);
		}).orElseGet(
				() -> scoreRepository.save(new JudgeScore(hackathonId, ideaId, judgeId, criterionId, score, comment)));
	}

	/**
	 * 整份委员会评价中的单项分数。
	 *
	 * @param criterionId 评分指标 ID
	 * @param score 提交的指标分数
	 */
	public record CriterionScore(UUID criterionId, int score) {
	}

	/**
	 * 先验证提交覆盖当前全部评分指标，再在同一事务内保存每一项分数和评语。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param scores 每个当前指标恰好提交一次的分数列表
	 * @param comment 评委的可选评语
	 * @return 本次保存的逐项评分记录
	 * @throws IllegalArgumentException 指标缺失、重复或分数超出范围时
	 */
	@Transactional
	public List<JudgeScore> submitEvaluation(UUID hackathonId, UUID ideaId, UUID judgeId, List<CriterionScore> scores,
			String comment) {
		var criteria = currentCriteria(hackathonId);
		requireScorableIdea(hackathonId, ideaId, judgeId, criteria, true);
		if (criteria.stream().anyMatch(DigitalPioneerCriteria::official) && criteria.size() != 3)
			throw new IllegalArgumentException("Use the three current award-category criteria");
		var expected = criteria.stream().map(c -> c.getId()).collect(Collectors.toSet());
		var supplied = new HashSet<UUID>();
		if (scores == null || scores.isEmpty())
			throw new IllegalArgumentException("All criteria must be scored");
		for (var score : scores) {
			if (score.criterionId() == null || !supplied.add(score.criterionId()) || score.score() < 1
					|| score.score() > 10)
				throw new IllegalArgumentException("Provide each criterion once with an integer score from 1 to 10");
		}
		if (!expected.equals(supplied))
			throw new IllegalArgumentException("All award criteria must be scored together");
		return scores.stream().map(s -> saveScore(hackathonId, ideaId, judgeId, s.criterionId(), s.score(), comment))
				.toList();
	}

	/**
	 * 校验资格后删除本人对指定提名已保存的评分明细。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 */
	@Transactional
	public void deleteEvaluation(UUID hackathonId, UUID ideaId, UUID judgeId) {
		requireScorableIdea(hackathonId, ideaId, judgeId, currentCriteria(hackathonId), false);
		scoreRepository.deleteAll(scoreRepository.findAllByIdeaId(ideaId).stream()
				.filter(score -> score.getJudgeId().equals(judgeId)).toList());
	}

	/**
	 * 取得活动当前使用的指标，并优先选用 BD 模板。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动生效的评分指标列表
	 */
	private List<VotingCriteria> currentCriteria(UUID hackathonId) {
		return DigitalPioneerCriteria.current(criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(hackathonId));
	}

	/**
	 * 校验评委资格、提名活动归属及提名状态，并在修改前锁定提名。
	 *
	 * @param hackathonId 活动 ID
	 * @param ideaId 提名 ID
	 * @param judgeId 评委账号 ID
	 * @param criteria 当前活动的评分指标集合
	 * @param submitting 是否提交或更新评分
	 */
	private void requireScorableIdea(UUID hackathonId, UUID ideaId, UUID judgeId, List<VotingCriteria> criteria,
			boolean submitting) {
		var reviewer = reviewer(hackathonId, judgeId);
		if (!reviewer.canScore())
			throw new NotAJudgeException(judgeId, hackathonId);
		mutationLock.acquire(ideaId);
		var idea = ideaRepository.findById(ideaId).orElseThrow(() -> new IllegalArgumentException("Case not found"));
		idea.requireApprovalPublished();
		if (!hackathonId.equals(idea.getHackathonId()))
			throw new IllegalArgumentException("Case belongs to another award");
		if (!isOpenForScoring(idea, criteria.stream().anyMatch(DigitalPioneerCriteria::official)))
			throw new NotAJudgeException(judgeId, hackathonId);
		if (submitting && reviewer.digitalPioneer()) {
			if (reviewer.excludedFrom(judgeId, idea))
				throw new AccessDeniedException("You cannot score this Digital Pioneer nomination.");
			if (!shortlist.contains(hackathonId, ideaId))
				throw new AccessDeniedException("This nomination has not been shortlisted for scoring.");
		}
	}

	public static class NotAJudgeException extends RuntimeException {
		public NotAJudgeException(UUID userId, UUID hackathonId) {
			super("User " + userId + " is not a judge for hackathon " + hackathonId);
		}
	}
}
