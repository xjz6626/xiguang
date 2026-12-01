"""Initial seed data so a fresh workspace opens directly into an atmospheric Warm Editorial session."""

from __future__ import annotations

import json

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.models import (
    Character,
    ChatBranch,
    ChatSession,
    CivitaiResource,
    Message,
    MessageSwipe,
    Persona,
    VoiceProfile,
)
from app.services.semantic_splitter import split_semantic_content


async def _ensure_starter_media_presets(db: AsyncSession) -> None:
    civ_count = await db.scalar(select(func.count(CivitaiResource.id)))
    if not civ_count:
        presets = [
            CivitaiResource(
                resource_type="checkpoint",
                air_id="demo/warm-canvas",
                name="本地暖光演示画布 (无需 Runware Key)",
                base_model="Demo",
                default_weight=1.0,
                notes="用于无 API Key 时即时测试异步生图队列与气泡画幅",
                is_favorite=0,
            ),
            CivitaiResource(
                resource_type="checkpoint",
                air_id="civitai:818750@915538",
                name="Lucereon IllustriousXL (二次元/高表现 · Runware 已验证)",
                base_model="Illustrious",
                default_weight=1.0,
                notes="Runware 实测可用 IllustriousXL 二次元模型",
                is_favorite=1,
            ),
            CivitaiResource(
                resource_type="checkpoint",
                air_id="civitai:923659@1033898",
                name="AYE Mix IllustriousXL (日系厚涂 · Runware 已验证)",
                base_model="Illustrious",
                default_weight=1.0,
                notes="Runware 实测可用 IllustriousXL 动漫插画模型",
                is_favorite=1,
            ),
            CivitaiResource(
                resource_type="checkpoint",
                air_id="runware:100@1",
                name="FLUX.1 Schnell (官方极速出图 · 4~8 步)",
                base_model="FLUX",
                default_weight=1.0,
                notes="Runware 官方 FLUX.1 极速模型，建议 Steps 4-8、CFG 1.0",
                is_favorite=1,
            ),
            CivitaiResource(
                resource_type="checkpoint",
                air_id="civitai:4201@105674",
                name="Realistic Vision V6.0 B1 (写实人像 · Runware 已验证)",
                base_model="SD1.5",
                default_weight=1.0,
                notes="Runware 实测可用写实摄影风格模型",
                is_favorite=0,
            ),
        ]
        db.add_all(presets)

    vp_count = await db.scalar(select(func.count(VoiceProfile.id)))
    if not vp_count:
        db.add(
            VoiceProfile(
                name="默认温柔女声",
                edge_voice_id="zh-CN-XiaoyiNeural",
                edge_rate="+0%",
                edge_pitch="+0Hz",
                indextts_params_json=json.dumps({"emo_alpha": 0.6}, ensure_ascii=False),
            )
        )
    await db.commit()


async def ensure_starter_data(db: AsyncSession) -> None:
    await _ensure_starter_media_presets(db)
    char_count = await db.scalar(select(func.count(Character.id)))
    if char_count and char_count > 0:
        return

    settings = get_settings()
    default_model = (
        settings.nanogpt_default_model
        if settings.nanogpt_api_key.strip()
        else "demo/warm-preview"
    )

    persona = Persona(
        name="旅人",
        description="偏爱安静夜晚与暖光氛围的来访者，细腻敏锐，善于倾听。",
        is_default=1,
    )
    db.add(persona)

    first_mes = (
        "*落地窗外正飘着细密的秋雨，屋里只留了一盏琥珀色玻璃罩台灯。苏晚晴披着一件米白色羊绒披肩，"
        "赤脚蜷在柔软的亚麻沙发一角，修长的指尖轻轻晃着半杯温热的梅子酒。听见玄关处钥匙轻响，"
        "她缓缓抬起眼睫，唇角漾开一抹带着些许微醺的柔和笑意。*\n\n"
        "“比平时晚了二十分钟呢，{{user}}。外面的风一定很冷吧？别站在门口吹风了，快过来坐到我身边。”\n\n"
        "*她顺手把靠垫往自己身侧拍了拍，灯影在她锁骨与发梢间轻轻摇曳。*\n\n"
        "(其实从半小时前开始，就一直在悄悄听走廊里的脚步声了)\n\n"
        "<status>\n"
        '{"affinity": 72, "intimacy": 58, "mood": "微醺期盼", "outfit": "酒红色丝绒吊带长裙 · 米白羊绒披肩", "location": "暖光客厅 · 落地窗沙发"}\n'
        "</status>"
    )
    alt_greeting = (
        "*书房里飘着淡淡的雪松与红茶香气，老式唱片机正低声转着舒缓的爵士曲。苏晚晴靠在胡桃木书桌边，"
        "手里还捏着刚合上的精装诗集，见你推门而入，她将书签轻轻夹好，缓步走到你面前替你拂去肩头微凉的雨汽。*\n\n"
        "“今晚总算只剩下我们两个人了，{{user}}。想先喝一口刚温好的果酒，还是……先听我把刚才没说完的话讲完？”\n\n"
        "<status>\n"
        '{"affinity": 75, "intimacy": 62, "mood": "温柔试探", "outfit": "香槟色真丝衬衫 · 高腰暖棕长裙", "location": "私密书房 · 暖光壁炉旁"}\n'
        "</status>"
    )

    character = Character(
        name="苏晚晴",
        nickname="晚晴",
        spec_version="v3",
        description=(
            "苏晚晴，26岁，独立画廊策展人兼自由插画师。容貌清丽温婉，黑茶色长卷发常松散地垂在肩侧，"
            "琥珀色眼眸在暖光下总是带着几分慵懒与含情。她习惯在夜晚的私密空间里卸下白日的克制，"
            "语气温柔而富有分寸感的撩拨，擅长捕捉对方细微的情绪波动。"
        ),
        personality="温柔细腻、略带微醺的优雅与试探、感性且专注、重视私密氛围中的真实情绪流动。",
        scenario="秋雨绵绵的夜晚，城市高层的私密暖光公寓内，只有琥珀色台灯、轻柔音乐与你们二人。",
        first_mes=first_mes,
        alternate_greetings_json=json.dumps([alt_greeting], ensure_ascii=False),
        mes_example="",
        system_prompt="",
        post_history_instructions="保持细腻自然的文学笔触，每轮回复结尾附带准确的 <status> JSON 状态卡片。",
        creator="Built-in Starter",
        character_version="1.0",
        tags_json=json.dumps(["暖光私密", "现代都市", "文学沉浸"], ensure_ascii=False),
        visual_anchor_json=json.dumps(
            {
                "character_tags": "1girl, solo, elegant young woman, long wavy dark brown hair, warm amber eyes, soft warm indoor lighting, intimate editorial portrait",
            },
            ensure_ascii=False,
        ),
        is_pinned=1,
    )
    db.add(character)
    await db.flush()

    session = ChatSession(
        character_id=character.id,
        persona_id=persona.id,
        title="秋雨夜的暖光客厅",
        authors_note="",
        authors_note_depth=1,
        cache_mode="strict",
        llm_config_json=json.dumps(
            {
                "model": default_model,
                "temperature": 0.85,
                "top_p": 0.95,
                "max_tokens": 1200,
                "include_status_instruction": True,
                "inject_runtime_clock": True,
            },
            ensure_ascii=False,
        ),
        summary_stats_json=json.dumps(
            {"total_cost_usd": 0.0, "avg_cache_hit_ratio": 0.0, "assistant_turns": 0},
            ensure_ascii=False,
        ),
    )
    db.add(session)
    await db.flush()

    root_msg = Message(
        session_id=session.id,
        parent_id=None,
        parent_swipe_id=None,
        role="assistant",
        depth=0,
    )
    db.add(root_msg)
    await db.flush()

    visual_anchor = json.loads(character.visual_anchor_json)
    greetings = [first_mes, alt_greeting]
    first_swipe_id: str | None = None
    for idx, raw_greeting in enumerate(greetings):
        rendered = raw_greeting.replace("{{user}}", persona.name).replace("{{char}}", character.name)
        split = split_semantic_content(rendered, visual_anchor=visual_anchor)
        swipe = MessageSwipe(
            message_id=root_msg.id,
            swipe_index=idx,
            raw_content=rendered,
            think_content=split.think_content,
            spoken_text=split.spoken_text,
            visual_cue=split.visual_cue,
            status_json=json.dumps(split.status_json, ensure_ascii=False) if split.status_json else None,
            model_name="greeting",
            finish_reason="stop",
        )
        db.add(swipe)
        await db.flush()
        if idx == 0:
            first_swipe_id = swipe.id

    root_msg.active_swipe_id = first_swipe_id
    session.active_leaf_message_id = root_msg.id

    main_branch = ChatBranch(
        session_id=session.id,
        name="主线剧情",
        fork_message_id=root_msg.id,
        leaf_message_id=root_msg.id,
    )
    db.add(main_branch)
    await db.commit()
