package wtf.hackhub.application.idea;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import wtf.hackhub.domain.Idea;
import wtf.hackhub.infrastructure.persistence.idea.IdeaRepository;
import wtf.hackhub.infrastructure.persistence.idea.IdeaVoteRepository;

import java.util.UUID;
import java.util.List;
import java.util.Set;

/**
 * 读取活动提名和本人投票状态，供提名详情、展示、评分和后台管理使用。
 */
@Service
public class GetIdeasUseCase {

	private final IdeaRepository ideaRepository;
	private final IdeaVoteRepository voteRepository;

	public GetIdeasUseCase(IdeaRepository ideaRepository, IdeaVoteRepository voteRepository) {
		this.ideaRepository = ideaRepository;
		this.voteRepository = voteRepository;
	}

	/**
	 * 分页读取活动中已获批或兼容的历史提名。
	 *
	 * @param hackathonId 活动 ID
	 * @param pageable 分页参数
	 * @return 按创建时间倒序的提名分页
	 */
	@Transactional(readOnly = true)
	public Page<Idea> listByHackathon(UUID hackathonId, Pageable pageable) {
		return ideaRepository.findByHackathonIdOrderByCreatedAtDesc(hackathonId, pageable);
	}

	/**
	 * 读取活动内各状态的提名。
	 *
	 * @param hackathonId 活动 ID
	 * @param pageable 分页参数
	 * @return 按创建时间和 ID 排序的管理列表
	 */
	@Transactional(readOnly = true)
	public Page<Idea> listForManagement(UUID hackathonId, Pageable pageable) {
		return ideaRepository.findByHackathonIdOrderByCreatedAtDescIdDesc(hackathonId, pageable);
	}

	/**
	 * 按 ID 加载一条提名。
	 *
	 * @param id 要读取的提名 ID
	 * @return 存在的提名实体
	 */
	@Transactional(readOnly = true)
	public Idea getById(UUID id) {
		var idea = ideaRepository.findById(id).orElseThrow(() -> new VoteIdeaUseCase.IdeaNotFoundException(id));
		idea.requireApprovalPublished();
		return idea;
	}

	/**
	 * 在当前分页内批量检查用户已投票的提名。
	 *
	 * @param ideaIds 待处理的提名 ID 集合
	 * @param userId 当前用户的账号 ID
	 * @return 已投票提名 ID 集合，未登录或空列表时为空
	 */
	@Transactional(readOnly = true)
	public Set<UUID> votedIdeaIds(List<UUID> ideaIds, UUID userId) {
		if (userId == null || ideaIds.isEmpty()) return Set.of();
		return Set.copyOf(voteRepository.findVotedIdeaIds(userId, ideaIds));
	}

	/**
	 * 检查一条提名对当前用户的投票状态。
	 *
	 * @param ideaId 提名 ID
	 * @param userId 当前用户账号 ID，可为空
	 * @return 已有票时为 true，未登录时为 false
	 */
	@Transactional(readOnly = true)
	public boolean hasVoted(UUID ideaId, UUID userId) {
		return userId != null && voteRepository.existsByIdeaIdAndUserId(ideaId, userId);
	}
}
