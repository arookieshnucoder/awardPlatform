package wtf.hackhub.presentation.idea;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.responses.ApiResponse;
import io.swagger.v3.oas.annotations.responses.ApiResponses;
import io.swagger.v3.oas.annotations.tags.Tag;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.*;
import wtf.hackhub.application.idea.ManageVotingCriteriaUseCase;
import wtf.hackhub.domain.VotingCriteria;

import java.util.List;
import java.util.UUID;

/**
 * 活动评分指标查询和配置的 HTTP 入口。
 */
@Tag(name = "Voting Criteria", description = "Weighted scoring criteria per hackathon")
@RestController
@RequestMapping("/api/v1/hackathons/{hackathonId}/voting-criteria")
public class VotingCriteriaController {

	private final ManageVotingCriteriaUseCase useCase;

	public VotingCriteriaController(ManageVotingCriteriaUseCase useCase) {
		this.useCase = useCase;
	}

	/**
	 * 读取活动评分指标。
	 *
	 * @param hackathonId 活动 ID
	 * @return 按配置顺序排列的指标响应
	 */
	@Operation(summary = "List voting criteria for a hackathon")
	@ApiResponses({@ApiResponse(responseCode = "200", description = "Success"),
			@ApiResponse(responseCode = "401", description = "Not authenticated")})
	@GetMapping
	public List<CriteriaResponse> list(@PathVariable UUID hackathonId) {
		return useCase.listForHackathon(hackathonId).stream().map(CriteriaResponse::from).toList();
	}

	/**
	 * 新增一个通用活动的评分指标。
	 *
	 * @param hackathonId 活动 ID
	 * @param req 指标名称、说明、权重及显示顺序
	 * @return 保存后的指标响应
	 */
	@Operation(summary = "Create a voting criterion for a hackathon")
	@ApiResponses({@ApiResponse(responseCode = "201", description = "Criterion created"),
			@ApiResponse(responseCode = "400", description = "Validation failed"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "403", description = "Insufficient role")})
	@PreAuthorize("hasRole('ADMIN') or (hasRole('MANAGER') and @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication))")
	@PostMapping
	@ResponseStatus(HttpStatus.CREATED)
	public CriteriaResponse create(@PathVariable UUID hackathonId, @Valid @RequestBody CreateCriteriaRequest req) {
		VotingCriteria c = useCase.create(hackathonId, req.name(), req.description(), req.weight(), req.displayOrder());
		return CriteriaResponse.from(c);
	}

	/**
	 * 删除活动下的指定评分指标。
	 *
	 * @param hackathonId 活动 ID
	 * @param criteriaId 评分指标 ID
	 */
	@Operation(summary = "Delete a voting criterion")
	@ApiResponses({@ApiResponse(responseCode = "204", description = "Deleted"),
			@ApiResponse(responseCode = "401", description = "Not authenticated"),
			@ApiResponse(responseCode = "403", description = "Insufficient role"),
			@ApiResponse(responseCode = "404", description = "Criterion not found")})
	@PreAuthorize("hasRole('ADMIN') or (hasRole('MANAGER') and @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication))")
	@DeleteMapping("/{criteriaId}")
	@ResponseStatus(HttpStatus.NO_CONTENT)
	public void delete(@PathVariable UUID hackathonId, @PathVariable UUID criteriaId) {
		useCase.delete(hackathonId, criteriaId);
	}

	/**
	 * 为活动应用 Digital Pioneer 的三项评分模板。
	 *
	 * @param hackathonId 活动 ID
	 * @return 活动应用模板后的指标列表
	 */
	@PostMapping("/award-template")
	@PreAuthorize("hasRole('ADMIN') or (hasRole('MANAGER') and @hackathonSecurity.isOwnerOrOrgManager(#hackathonId, authentication))")
	public List<CriteriaResponse> applyAwardTemplate(@PathVariable UUID hackathonId) {
		return useCase.applyAwardTemplate(hackathonId).stream().map(CriteriaResponse::from).toList();
	}

	/**
	 * 单个评分指标的对外视图。
	 *
	 * @param id 指标 ID
	 * @param hackathonId 活动 ID
	 * @param name 显示名称
	 * @param description 评分指标说明
	 * @param weight 指标配置权重百分比
	 * @param displayOrder 指标显示顺序
	 */
	public record CriteriaResponse(UUID id, UUID hackathonId, String name, String description, int weight,
			int displayOrder) {
		/**
		 * 将评分指标实体转换为 HTTP 响应。
		 *
		 * @param c 待转换的评分指标实体
		 * @return 指标视图
		 */
		static CriteriaResponse from(VotingCriteria c) {
			return new CriteriaResponse(c.getId(), c.getHackathonId(), c.getName(), c.getDescription(), c.getWeight(),
					c.getDisplayOrder());
		}
	}

	/**
	 * 新增活动评分指标的请求体。
	 *
	 * @param name 显示名称
	 * @param description 可选的指标说明
	 * @param weight 指标配置权重百分比
	 * @param displayOrder 指标显示顺序
	 */
	public record CreateCriteriaRequest(@NotBlank @Size(max = 100) String name, String description,
			@Min(1) @Max(100) int weight, @Min(0) int displayOrder) {
	}
}
