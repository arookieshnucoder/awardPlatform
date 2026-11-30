package wtf.hackhub.application.judging;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.domain.Profile;
import wtf.hackhub.infrastructure.persistence.auth.ProfileRepository;
import wtf.hackhub.infrastructure.persistence.judging.HackathonJudgeRepository;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

/**
 * 读取活动的手动评委分配，并补充账号的展示资料。
 */
@Service
public class GetHackathonJudgesUseCase {

	private final HackathonJudgeRepository judgeRepository;
	private final ProfileRepository profileRepository;

	public GetHackathonJudgesUseCase(HackathonJudgeRepository judgeRepository, ProfileRepository profileRepository) {
		this.judgeRepository = judgeRepository;
		this.profileRepository = profileRepository;
	}

	/**
	 * 查询指定活动的所有手动评委。
	 *
	 * @param hackathonId 活动 ID
	 * @return 包含评委身份及邀请信息的列表
	 */
	@Transactional(readOnly = true)
	public List<JudgeEntry> execute(UUID hackathonId) {
		return judgeRepository.findAllByHackathonId(hackathonId).stream().map(judge -> {
			Profile profile = profileRepository.findById(judge.getUserId()).orElse(null);
			String name = profile != null ? profile.getName() : null;
			String email = profile != null ? profile.getEmail() : null;
			return new JudgeEntry(judge.getId(), judge.getHackathonId(), judge.getUserId(), name, email,
					judge.getInvitedBy(), judge.getInvitedAt());
		}).toList();
	}

	/**
	 * 一条手动评委分配及对应账号资料。
	 *
	 * @param id 评委分配记录 ID
	 * @param hackathonId 活动 ID
	 * @param userId 评委账号 ID
	 * @param name 显示名称
	 * @param email 评委账号邮箱，可为空
	 * @param invitedBy 发出邀请的账号 ID
	 * @param invitedAt 分配评委的时间
	 */
	public record JudgeEntry(UUID id, UUID hackathonId, UUID userId, String name, String email, UUID invitedBy,
			Instant invitedAt) {
	}
}
