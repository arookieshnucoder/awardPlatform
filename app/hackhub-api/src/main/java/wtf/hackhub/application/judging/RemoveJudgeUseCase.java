package wtf.hackhub.application.judging;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.infrastructure.persistence.judging.HackathonJudgeRepository;

import java.util.UUID;

/**
 * 撤销活动中的手动评委分配。
 */
@Service
public class RemoveJudgeUseCase {

	private final HackathonJudgeRepository judgeRepository;

	public RemoveJudgeUseCase(HackathonJudgeRepository judgeRepository) {
		this.judgeRepository = judgeRepository;
	}

	/**
	 * 移除指定账号在活动中的评委分配。
	 *
	 * @param hackathonId 活动 ID
	 * @param userId 要移除的评委账号 ID
	 */
	@Transactional
	public void execute(UUID hackathonId, UUID userId) {
		if (!judgeRepository.existsByHackathonIdAndUserId(hackathonId, userId)) {
			throw new JudgeNotFoundException(hackathonId, userId);
		}
		judgeRepository.deleteByHackathonIdAndUserId(hackathonId, userId);
	}

	public static class JudgeNotFoundException extends RuntimeException {
		public JudgeNotFoundException(UUID hackathonId, UUID userId) {
			super("Judge " + userId + " not found in hackathon " + hackathonId);
		}
	}
}
