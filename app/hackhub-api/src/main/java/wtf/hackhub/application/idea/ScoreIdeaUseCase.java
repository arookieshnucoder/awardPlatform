package wtf.hackhub.application.idea;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.application.judging.SubmitJudgeScoreUseCase;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.domain.IdeaScore;
import wtf.hackhub.domain.VotingCriteria;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaScoreRepository;
import wtf.hackhub.infrastructure.persistence.idea.VotingCriteriaRepository;

import java.math.BigDecimal;
import java.util.Locale;
import java.util.UUID;

/**
 * 处理兼容的通用逐指标评分，同时维护提名上的通用评分汇总值。
 */
@Service
public class ScoreIdeaUseCase {

	private final IdeaScoreRepository scoreRepository;
	private final IdeaRepository ideaRepository;
	private final VotingCriteriaRepository criteriaRepository;
	private final SubmitJudgeScoreUseCase judging;

	public ScoreIdeaUseCase(IdeaScoreRepository scoreRepository, IdeaRepository ideaRepository,
			VotingCriteriaRepository criteriaRepository, SubmitJudgeScoreUseCase judging) {
		this.scoreRepository = scoreRepository;
		this.ideaRepository = ideaRepository;
		this.criteriaRepository = criteriaRepository;
		this.judging = judging;
	}

	/**
	 * 保存当前用户在同一提名和指标上的评分，并重新计算通用加权分和去重人数。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 通用评分人的账号 ID
	 * @param criteriaId 评分指标 ID
	 * @param score 提交的指标分数
	 * @return 保存后的通用评分实体
	 */
	@Transactional
	public IdeaScore execute(UUID ideaId, UUID userId, UUID criteriaId, int score) {
		Idea idea = ideaRepository.findById(ideaId)
				.orElseThrow(() -> new VoteIdeaUseCase.IdeaNotFoundException(ideaId));
		idea.requireApprovalPublished();
		judging.checkBdScoringRestrictions(idea, userId);

		var rubric = criteriaRepository.findAllByHackathonIdOrderByDisplayOrder(idea.getHackathonId());
		if (rubric.stream().anyMatch(c -> c.getWeight() == 70 && c.getName().toLowerCase(Locale.ROOT).contains("behavior"))
				&& rubric.stream().anyMatch(c -> c.getWeight() == 30 && c.getName().toLowerCase(Locale.ROOT).contains("impact"))) {
			throw new IllegalArgumentException("Use the assigned committee evaluation form to score Digital Pioneer cases");
		}

		VotingCriteria criteria = criteriaRepository.findById(criteriaId)
				.orElseThrow(() -> new CriteriaNotFoundException(criteriaId));

		// Criteria must belong to the same hackathon as the idea
		if (!criteria.getHackathonId().equals(idea.getHackathonId())) {
			throw new CriteriaMismatchException(criteriaId, idea.getHackathonId());
		}

		IdeaScore ideaScore = scoreRepository.findByIdeaIdAndUserIdAndCriteriaId(ideaId, userId, criteriaId)
				.orElse(new IdeaScore(ideaId, userId, criteriaId, score));

		ideaScore.updateScore(score);
		IdeaScore saved = scoreRepository.save(ideaScore);

		// Recalculate and persist the weighted total score
		BigDecimal weighted = scoreRepository.calculateWeightedScore(ideaId, idea.getHackathonId());
		int voters = scoreRepository.countDistinctVoters(ideaId);
		idea.updateScore(weighted, voters);
		ideaRepository.save(idea);

		return saved;
	}

	public static class CriteriaNotFoundException extends RuntimeException {
		public CriteriaNotFoundException(UUID id) {
			super("Voting criteria not found: " + id);
		}
	}

	public static class CriteriaMismatchException extends RuntimeException {
		public CriteriaMismatchException(UUID criteriaId, UUID hackathonId) {
			super("Criteria " + criteriaId + " does not belong to hackathon " + hackathonId);
		}
	}
}
